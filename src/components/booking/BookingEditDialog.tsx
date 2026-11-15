import { useState, useEffect } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useBusiness } from "@/contexts/BusinessContext";
import { usePaymentStatus } from "@/hooks/bookings";
import { getPrivacySettings } from "@/components/settings/PrivacySettings";
import { format, parseISO } from "date-fns";
import { Trash2, Clock, User, Calendar, CreditCard, CheckCircle, CircleDollarSign, CheckCheck, ChevronDown, Banknote, Smartphone, Building2 } from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { BookingImageUpload } from "./BookingImageUpload";
import { BookingCompleteDialog } from "./BookingCompleteDialog";
import { BookingScheduleActions } from "./BookingScheduleActions";
import { getWorkflowConfig } from "@/components/settings/WorkflowAutomationSettings";

interface Booking {
  id: string;
  start_time: string;
  end_time: string;
  status: string;
  customer_name: string | null;
  customer_email: string | null;
  customer_phone: string | null;
  notes: string | null;
  service_id: string | null;
  staff_id: string | null;
  image_urls: string[] | null;
  payment_status?: string;
  total_price?: number | null;
  deposit_amount?: number | null;
  amount_paid?: number | null;
}

interface Service {
  id: string;
  name: string;
  duration_minutes: number;
  price?: number | null;
}

interface Staff {
  id: string;
  name: string;
}

interface BookingEditDialogProps {
  booking: Booking | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  services: Service[];
  staffList: Staff[];
  onUpdate: () => void;
}

const statusOptions = [
  { value: "pending", label: "Pending" },
  { value: "confirmed", label: "Confirmed" },
  { value: "completed", label: "Completed" },
  { value: "cancelled", label: "Cancelled" },
];

export function BookingEditDialog({
  booking,
  open,
  onOpenChange,
  services,
  staffList,
  onUpdate,
}: BookingEditDialogProps) {
  const { currentBusiness, isResellerMode } = useBusiness();
  const { getPaymentConfig, markDepositPaid, markPaidInFull, recordPayment } = usePaymentStatus();
  
  // Get privacy settings
  const privacySettings = getPrivacySettings(currentBusiness?.settings as Record<string, unknown> | null);
  const hideContactInfo = isResellerMode && !privacySettings.share_customer_contact_with_reseller;
  const hideNotes = isResellerMode && !privacySettings.share_booking_notes_with_reseller;
  const [editData, setEditData] = useState({
    customerName: "",
    customerEmail: "",
    customerPhone: "",
    status: "confirmed",
    notes: "",
    serviceId: "",
    staffId: "",
    imageUrls: [] as string[],
  });
  const [loading, setLoading] = useState(false);
  const [paymentLoading, setPaymentLoading] = useState(false);
  const [completeDialogOpen, setCompleteDialogOpen] = useState(false);
  const [customPaymentOpen, setCustomPaymentOpen] = useState(false);
  const [customAmount, setCustomAmount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("cash");

  useEffect(() => {
    if (booking) {
      setEditData({
        customerName: booking.customer_name || "",
        customerEmail: booking.customer_email || "",
        customerPhone: booking.customer_phone || "",
        status: booking.status,
        notes: booking.notes || "",
        serviceId: booking.service_id || "",
        staffId: booking.staff_id || "",
        imageUrls: booking.image_urls || [],
      });
    }
  }, [booking]);

  const handleUpdate = async () => {
    if (!booking) return;
    setLoading(true);

    let error: Error | null = null;
    const statusChanged = editData.status !== booking.status;

    if (isResellerMode) {
      // In reseller mode, we need to use RPCs for updates
      // First, update the status if it changed (via RPC with audit logging)
      if (statusChanged) {
        const { error: statusError } = await supabase.rpc("reseller_update_booking_status", {
          p_booking_id: booking.id,
          p_new_status: editData.status,
        });
        if (statusError) {
          error = statusError;
        }
      }
      
      // For other fields, resellers in RLS mode can still update via direct query
      // since RLS allows read but we need to be careful here
      // For full reseller mode safety, you'd create reseller_update_booking RPC
      // For now, we use direct update for non-status fields
      if (!error) {
        const { error: updateError } = await supabase
          .from("bookings")
          .update({
            customer_name: editData.customerName,
            customer_email: editData.customerEmail || null,
            customer_phone: editData.customerPhone || null,
            // Skip status update here if already done via RPC
            ...(statusChanged ? {} : { status: editData.status }),
            notes: editData.notes || null,
            service_id: editData.serviceId || null,
            staff_id: editData.staffId || null,
            image_urls: editData.imageUrls.length > 0 ? editData.imageUrls : null,
          })
          .eq("id", booking.id);
        if (updateError) {
          error = updateError;
        }
      }
    } else {
      // Normal mode: direct update
      const { error: updateError } = await supabase
        .from("bookings")
        .update({
          customer_name: editData.customerName,
          customer_email: editData.customerEmail || null,
          customer_phone: editData.customerPhone || null,
          status: editData.status,
          notes: editData.notes || null,
          service_id: editData.serviceId || null,
          staff_id: editData.staffId || null,
          image_urls: editData.imageUrls.length > 0 ? editData.imageUrls : null,
        })
        .eq("id", booking.id);
      if (updateError) {
        error = updateError;
      }
    }

    setLoading(false);

    if (error) {
      if (error.message?.includes("reseller_not_linked_to_business")) {
        toast.error("You are not authorized to manage this booking");
      } else {
        toast.error("Failed to update booking");
      }
      return;
    }

    toast.success("Booking updated!");
    onOpenChange(false);
    onUpdate();
  };

  const handleDelete = async () => {
    if (!booking) return;
    
    const confirmed = window.confirm("Are you sure you want to delete this booking?");
    if (!confirmed) return;

    setLoading(true);
    const { error } = await supabase.from("bookings").delete().eq("id", booking.id);
    setLoading(false);

    if (error) {
      toast.error("Failed to delete booking");
      return;
    }

    toast.success("Booking deleted");
    onOpenChange(false);
    onUpdate();
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case "confirmed":
        return "bg-foreground text-background";
      case "pending":
        return "bg-muted-foreground text-background";
      case "cancelled":
        return "bg-destructive text-destructive-foreground";
      case "completed":
        return "bg-muted text-muted-foreground";
      default:
        return "bg-secondary text-secondary-foreground";
    }
  };

  if (!booking) return null;

  const service = services.find((s) => s.id === booking.service_id);
  const staff = staffList.find((s) => s.id === booking.staff_id);
  const paymentConfig = getPaymentConfig();
  
  const paymentStatus = booking.payment_status || "unpaid";
  const totalPrice = booking.total_price || service?.price || 0;
  const depositAmount = booking.deposit_amount || 0;
  const amountPaid = booking.amount_paid || 0;
  
  const handleMarkDepositPaid = async () => {
    setPaymentLoading(true);
    const success = await markDepositPaid(booking.id, {
      id: booking.id,
      status: booking.status,
      payment_status: paymentStatus,
      total_price: totalPrice,
      deposit_amount: depositAmount,
      amount_paid: amountPaid,
    });
    setPaymentLoading(false);
    if (success) {
      onUpdate();
    }
  };

  const handleMarkPaidInFull = async () => {
    setPaymentLoading(true);
    const success = await markPaidInFull(booking.id, {
      id: booking.id,
      status: booking.status,
      payment_status: paymentStatus,
      total_price: totalPrice,
      deposit_amount: depositAmount,
      amount_paid: amountPaid,
    });
    setPaymentLoading(false);
    if (success) {
      onUpdate();
    }
  };

  const handleCompleteBooking = async (revenueAmount: number) => {
    setLoading(true);
    
    const workflowConfig = getWorkflowConfig(currentBusiness?.settings as Record<string, unknown> | null);
    
    const updateData: Record<string, unknown> = {
      status: "completed",
    };

    // Add revenue if configured
    if (workflowConfig.autoAddRevenueOnComplete) {
      updateData.total_price = revenueAmount;
      updateData.amount_paid = revenueAmount;
      updateData.payment_status = "paid";
    }

    const { error } = await supabase
      .from("bookings")
      .update(updateData)
      .eq("id", booking.id);

    setLoading(false);

    if (error) {
      toast.error("Failed to complete booking");
      return;
    }

    toast.success(`Booking completed! £${revenueAmount.toFixed(2)} added to revenue`);
    onOpenChange(false);
    onUpdate();
  };

  const getPaymentStatusBadge = () => {
    switch (paymentStatus) {
      case "paid":
        return <Badge className="bg-primary/20 text-primary border-primary/30">Paid in Full</Badge>;
      case "deposit_paid":
        return <Badge className="bg-accent/20 text-accent-foreground border-accent/30">Deposit Paid</Badge>;
      default:
        return <Badge variant="outline" className="text-muted-foreground">Unpaid</Badge>;
    }
  };

  // Can show complete button if status is confirmed or pending
  const canComplete = booking.status === "confirmed" || booking.status === "pending";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display">Edit Booking</DialogTitle>
          <DialogDescription className="flex items-center gap-4 pt-2">
            <span className="flex items-center gap-1">
              <Calendar className="w-4 h-4" />
              {format(parseISO(booking.start_time), "MMM d, yyyy")}
            </span>
            <span className="flex items-center gap-1">
              <Clock className="w-4 h-4" />
              {format(parseISO(booking.start_time), "HH:mm")} - {format(parseISO(booking.end_time), "HH:mm")}
            </span>
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 mt-2 max-h-[60vh] overflow-y-auto pr-1">
          {currentBusiness && <BookingScheduleActions
            key={booking.id}
            bookingId={booking.id}
            businessId={currentBusiness.id}
            timezone={currentBusiness.timezone || "Europe/London"}
            staffList={staffList}
            onSaved={() => { onOpenChange(false); onUpdate(); }}
          />}
          {/* Status */}
          <div className="space-y-2">
            <Label>Status</Label>
            <Select
              value={editData.status}
              onValueChange={(v) => setEditData({ ...editData, status: v })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {statusOptions.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Payment Status */}
          {(totalPrice > 0 || paymentConfig.requireDeposit) && (
            <div className="space-y-3 p-4 rounded-lg border border-border bg-muted/30">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <CreditCard className="w-4 h-4 text-muted-foreground" />
                  <Label className="font-medium">Payment</Label>
                </div>
                {getPaymentStatusBadge()}
              </div>
              
              {totalPrice > 0 && (
                <div className="text-sm text-muted-foreground space-y-1">
                  <div className="flex justify-between">
                    <span>Total:</span>
                    <span className="font-medium text-foreground">£{totalPrice.toFixed(2)}</span>
                  </div>
                  {depositAmount > 0 && (
                    <div className="flex justify-between">
                      <span>Deposit required:</span>
                      <span>£{depositAmount.toFixed(2)}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span>Amount paid:</span>
                    <span className={amountPaid > 0 ? "text-primary font-medium" : ""}>
                      £{amountPaid.toFixed(2)}
                    </span>
                  </div>
                  {totalPrice > amountPaid && (
                    <div className="flex justify-between font-medium">
                      <span>Remaining:</span>
                      <span className="text-foreground">£{(totalPrice - amountPaid).toFixed(2)}</span>
                    </div>
                  )}
                </div>
              )}
              
              {/* Quick Payment Actions */}
              {paymentStatus !== "paid" && (
                <div className="flex gap-2 pt-2">
                  {depositAmount > 0 && paymentStatus === "unpaid" && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="flex-1"
                      disabled={paymentLoading}
                      onClick={handleMarkDepositPaid}
                    >
                      <CheckCircle className="w-4 h-4 mr-1" />
                      Deposit Paid
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    className="flex-1"
                    disabled={paymentLoading}
                    onClick={handleMarkPaidInFull}
                  >
                    <CircleDollarSign className="w-4 h-4 mr-1" />
                    Paid in Full
                  </Button>
                </div>
              )}

              {/* Expandable Custom Payment Entry */}
              {paymentStatus !== "paid" && (
                <Collapsible open={customPaymentOpen} onOpenChange={setCustomPaymentOpen}>
                  <CollapsibleTrigger asChild>
                    <Button variant="ghost" size="sm" className="w-full justify-between text-xs text-muted-foreground hover:text-foreground">
                      Record partial or custom payment
                      <ChevronDown className={`w-3 h-3 transition-transform ${customPaymentOpen ? "rotate-180" : ""}`} />
                    </Button>
                  </CollapsibleTrigger>
                  <CollapsibleContent className="space-y-3 pt-2">
                    <div className="space-y-2">
                      <Label className="text-xs">Amount Received</Label>
                      <div className="relative">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">£</span>
                        <Input
                          type="number"
                          min="0"
                          step="0.01"
                          placeholder={(totalPrice - amountPaid).toFixed(2)}
                          value={customAmount}
                          onChange={(e) => setCustomAmount(e.target.value)}
                          className="pl-7"
                        />
                      </div>
                    </div>
                    <div className="space-y-2">
                      <Label className="text-xs">Payment Method</Label>
                      <div className="grid grid-cols-4 gap-1.5">
                        {[
                          { value: "cash", label: "Cash", icon: Banknote },
                          { value: "card", label: "Card", icon: CreditCard },
                          { value: "transfer", label: "Transfer", icon: Building2 },
                          { value: "other", label: "Other", icon: Smartphone },
                        ].map(({ value, label, icon: Icon }) => (
                          <Button
                            key={value}
                            type="button"
                            variant={paymentMethod === value ? "default" : "outline"}
                            size="sm"
                            className="flex-col h-auto py-2 px-1 text-xs gap-1"
                            onClick={() => setPaymentMethod(value)}
                          >
                            <Icon className="w-3.5 h-3.5" />
                            {label}
                          </Button>
                        ))}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      className="w-full"
                      disabled={paymentLoading || !customAmount || parseFloat(customAmount) <= 0}
                      onClick={async () => {
                        const amount = parseFloat(customAmount);
                        if (isNaN(amount) || amount <= 0) {
                          toast.error("Enter a valid amount");
                          return;
                        }
                        setPaymentLoading(true);
                        const success = await recordPayment(booking.id, amount, {
                          id: booking.id,
                          status: booking.status,
                          payment_status: paymentStatus,
                          total_price: totalPrice,
                          deposit_amount: depositAmount,
                          amount_paid: amountPaid,
                        });
                        setPaymentLoading(false);
                        if (success) {
                          setCustomAmount("");
                          setCustomPaymentOpen(false);
                          onUpdate();
                        }
                      }}
                    >
                      <Banknote className="w-4 h-4 mr-1" />
                      Record ${customAmount || "0.00"} {paymentMethod}
                    </Button>
                  </CollapsibleContent>
                </Collapsible>
              )}
            </div>
          )}

          {/* Customer Info */}
          <div className="space-y-2">
            <Label>Customer Name</Label>
            <Input
              value={editData.customerName}
              onChange={(e) => setEditData({ ...editData, customerName: e.target.value })}
            />
          </div>

          {/* Contact Info - Hidden in reseller mode if privacy setting is off */}
          {hideContactInfo ? (
            <div className="p-3 rounded-lg bg-muted/50 border border-border flex items-center gap-2 text-sm text-muted-foreground">
              <User className="w-4 h-4" />
              Customer contact info is private
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Email</Label>
                <Input
                  type="email"
                  value={editData.customerEmail}
                  onChange={(e) => setEditData({ ...editData, customerEmail: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label>Phone</Label>
                <Input
                  value={editData.customerPhone}
                  onChange={(e) => setEditData({ ...editData, customerPhone: e.target.value })}
                />
              </div>
            </div>
          )}

          {/* Service & Staff */}
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Service</Label>
              <Select
                value={editData.serviceId}
                onValueChange={(v) => setEditData({ ...editData, serviceId: v })}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select service" />
                </SelectTrigger>
                <SelectContent>
                  {services.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Staff</Label>
              <Select
                value={editData.staffId}
                onValueChange={(v) => setEditData({ ...editData, staffId: v })}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select staff" />
                </SelectTrigger>
                <SelectContent>
                  {staffList.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Notes - Hidden in reseller mode if privacy setting is off */}
          {hideNotes ? (
            <div className="p-3 rounded-lg bg-muted/50 border border-border flex items-center gap-2 text-sm text-muted-foreground">
              <Clock className="w-4 h-4" />
              Booking notes are private
            </div>
          ) : (
            <div className="space-y-2">
              <Label>Notes</Label>
              <Textarea
                value={editData.notes}
                onChange={(e) => setEditData({ ...editData, notes: e.target.value })}
                rows={2}
              />
            </div>
          )}

          {/* Photo Attachments */}
          <BookingImageUpload
            images={editData.imageUrls}
            onImagesChange={(urls) => setEditData({ ...editData, imageUrls: urls })}
            bookingId={booking.id}
          />
        </div>

        <DialogFooter className="flex justify-between mt-4">
          <Button
            variant="destructive"
            size="sm"
            onClick={handleDelete}
            disabled={loading}
          >
            <Trash2 className="w-4 h-4 mr-1" />
            Delete
          </Button>
          <div className="flex gap-2">
            {canComplete && (
              <Button 
                variant="outline" 
                onClick={() => setCompleteDialogOpen(true)} 
                disabled={loading}
                className="border-primary/50 text-primary hover:bg-primary/10"
              >
                <CheckCheck className="w-4 h-4 mr-1" />
                Complete
              </Button>
            )}
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={loading}>
              Cancel
            </Button>
            <Button onClick={handleUpdate} disabled={loading} className="gradient-primary">
              Save Changes
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>

      {/* Complete Booking Dialog */}
      <BookingCompleteDialog
        open={completeDialogOpen}
        onOpenChange={setCompleteDialogOpen}
        bookingId={booking.id}
        customerName={booking.customer_name || "Customer"}
        serviceName={service?.name || "Service"}
        defaultPrice={totalPrice}
        onConfirm={handleCompleteBooking}
      />
    </Dialog>
  );
}
