import * as React from 'npm:react@18.3.1'
import {
  Body,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Preview,
  Section,
  Text,
} from 'npm:@react-email/components@0.0.22'
import type { TemplateEntry } from './registry.ts'

interface AppointmentReminderProps {
  customerName?: string
  businessName?: string
  serviceName?: string
  staffName?: string
  date?: string
  time?: string
  address?: string
  phone?: string
}

export function AppointmentReminderEmail({
  customerName = 'there',
  businessName = 'the salon',
  serviceName = 'your appointment',
  staffName = '',
  date = '',
  time = '',
  address = '',
  phone = '',
}: AppointmentReminderProps) {
  return (
    <Html>
      <Head />
      <Preview>{`Reminder: ${serviceName} at ${businessName}${date ? ` on ${date}` : ''}`}</Preview>
      <Body style={body}>
        <Container style={container}>
          <Heading style={heading}>Appointment reminder</Heading>
          <Text style={text}>Hi {customerName},</Text>
          <Text style={text}>Just a reminder of your upcoming appointment at {businessName}:</Text>

          <Section style={card}>
            <Text style={row}><strong>Service:</strong> {serviceName}</Text>
            {date ? <Text style={row}><strong>Date:</strong> {date}</Text> : null}
            {time ? <Text style={row}><strong>Time:</strong> {time}</Text> : null}
            {staffName ? <Text style={row}><strong>With:</strong> {staffName}</Text> : null}
            {address ? <Text style={row}><strong>Where:</strong> {address}</Text> : null}
            {phone ? <Text style={row}><strong>Phone:</strong> {phone}</Text> : null}
          </Section>

          <Text style={muted}>
            Need to change? Contact the salon{phone ? ` on ${phone}` : ''}.
          </Text>

          <Hr style={hr} />
          <Text style={footer}>{businessName}</Text>
        </Container>
      </Body>
    </Html>
  )
}

const body = {
  backgroundColor: '#ffffff',
  fontFamily:
    "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
  padding: '24px 0',
}
const container = {
  backgroundColor: '#ffffff',
  border: '1px solid #e5e5e5',
  borderRadius: '12px',
  margin: '0 auto',
  maxWidth: '560px',
  padding: '32px',
}
const heading = { color: '#0a0a0a', fontSize: '22px', fontWeight: 700, margin: '0 0 16px' }
const text = { color: '#333333', fontSize: '15px', lineHeight: '24px', margin: '0 0 12px' }
const card = {
  backgroundColor: '#fafafa',
  border: '1px solid #ededed',
  borderRadius: '8px',
  margin: '16px 0',
  padding: '16px',
}
const row = { color: '#0a0a0a', fontSize: '15px', lineHeight: '22px', margin: '0 0 6px' }
const muted = { color: '#666666', fontSize: '13px', lineHeight: '20px', margin: '12px 0 0' }
const hr = { borderColor: '#ededed', margin: '24px 0 12px' }
const footer = { color: '#999999', fontSize: '12px', margin: 0, textAlign: 'center' as const }

export const template = {
  component: AppointmentReminderEmail,
  displayName: 'Appointment reminder',
  subject: (data: AppointmentReminderProps) =>
    `Reminder: ${data?.serviceName ?? 'your appointment'}${
      data?.businessName ? ` at ${data.businessName}` : ''
    }${data?.date ? ` on ${data.date}` : ''}${data?.time ? ` ${data.time}` : ''}`,
  previewData: {
    customerName: 'Sarah',
    businessName: 'Guild Hair',
    serviceName: 'Cut & Blow Dry',
    staffName: 'Charlie',
    date: 'Friday 31 July',
    time: '2:00pm',
    address: '1 High Street',
    phone: '0115 000 0000',
  },
} satisfies TemplateEntry
