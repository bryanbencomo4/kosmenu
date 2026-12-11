import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { getServiceSupabaseClient } from '../../api/_lib/supabase-server';
import {
  formatSpaDateTime,
  type SpaAppointmentStatus,
} from '../../api/chat/_lib/spa-appointments';
import { digitsOnlyPhone } from '../../_lib/whatsapp-href';
import { CitaDetailClient, type CitaDetailData } from './CitaDetailClient';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const STATUS_LABEL: Record<SpaAppointmentStatus, string> = {
  pending: 'Pendiente de confirmación',
  confirmed: 'Confirmada',
  rejected: 'No aceptada',
  reschedule_proposed: 'Reagendar',
  cancelled: 'Cancelada',
};

type PageProps = {
  params: Promise<{ appointmentId: string }>;
};

async function loadAppointment(
  appointmentId: string,
): Promise<CitaDetailData | null> {
  if (!UUID_RE.test(appointmentId)) return null;
  try {
    const sb = getServiceSupabaseClient();
    const { data, error } = await sb
      .from('spa_appointment_requests')
      .select(
        'id,comercio_id,service_name,preferred_start_at,preferred_end_at,duration_minutes,customer_name,status,merchant_note',
      )
      .eq('id', appointmentId)
      .maybeSingle();
    if (error || !data) return null;
    const { data: shop } = await sb
      .from('comercios')
      .select('nombre,slug,whatsapp')
      .eq('id', data.comercio_id)
      .maybeSingle();
    const status = data.status as SpaAppointmentStatus;
    const waDigits = digitsOnlyPhone(shop?.whatsapp);
    return {
      appointmentId: String(data.id),
      comercioId: String(data.comercio_id),
      status,
      statusLabel: STATUS_LABEL[status] || status,
      serviceName: String(data.service_name || ''),
      preferredStartAt: String(data.preferred_start_at || ''),
      durationMinutes: Number(data.duration_minutes) || 60,
      customerName: String(data.customer_name || ''),
      merchantNote: data.merchant_note ? String(data.merchant_note) : null,
      businessName: shop?.nombre ? String(shop.nombre) : 'Negocio',
      businessSlug: shop?.slug ? String(shop.slug) : null,
      businessWhatsappDigits: waDigits.length >= 10 ? waDigits : null,
    };
  } catch {
    return null;
  }
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { appointmentId } = await params;
  const row = await loadAppointment(appointmentId.trim());
  if (!row) {
    return { title: 'Cita · El Menú XFA' };
  }
  return {
    title: `${row.serviceName} · ${row.businessName}`,
    description: `Cita ${row.statusLabel} — ${formatSpaDateTime(row.preferredStartAt)}`,
  };
}

export default async function CitaPublicPage({ params }: PageProps) {
  const { appointmentId } = await params;
  const row = await loadAppointment(appointmentId.trim());
  if (!row) notFound();
  return <CitaDetailClient data={row} />;
}
