'use client';

import { FormEvent, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';

export default function GuestSeminar() {
  const { trialId } = useParams<{ trialId: string }>(); const [offer, setOffer] = useState<any>(null); const [msg, setMsg] = useState(''); const [loading, setLoading] = useState(true);
  const [form, setForm] = useState<any>({ name: '', email: '', phone: '', emergency_contact: '', seat_type: 'handler', dog_name: '', organization_name: '' });
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(`/api/public/seminars/${trialId}`);
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || 'This seminar is not available.');
        if (!cancelled) setOffer(data.seminar || null);
      } catch (error) {
        if (!cancelled) setMsg(error instanceof Error ? error.message : 'Unable to load seminar.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [trialId]);
  if (loading) return <main className="mx-auto max-w-xl p-6">Loading seminar…</main>;
  if (!offer) return <main className="mx-auto max-w-xl p-6">{msg || 'This seminar is not available.'}</main>;
  const submit = async (e: FormEvent) => { e.preventDefault(); setMsg('Saving…'); const r = await fetch(`/api/public/trials/${trialId}/seminar/guest`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) }); const d = await r.json(); setMsg(r.ok ? `You are ${d.registration.status}. ${d.registration.seat_type === 'handler' ? 'Handler' : 'Audit'} space: $${Number(d.registration.fee).toFixed(2)}.` : d.error || 'Unable to register for the seminar.'); };
  const input = (key: string, label: string, required = false) => <label className="mb-3 block font-medium">{label}<input required={required} className="mt-1 block w-full rounded border bg-white p-2" value={form[key]} onChange={e => setForm((p: any) => ({ ...p, [key]: e.target.value }))} /></label>;
  return <main className="mx-auto max-w-2xl space-y-5 p-6"><header><h1 className="text-3xl font-bold">{offer.title}</h1>{offer.instructor_name && <p className="mt-1 text-lg">With {offer.instructor_name}</p>}{offer.starts_display && <p className="mt-2">{offer.starts_display}{offer.ends_display ? ` – ${offer.ends_display}` : ''}</p>}{offer.location && <p>{offer.location}</p>}<p className="mt-4 whitespace-pre-wrap text-slate-700">{offer.description}</p></header>
    <section className="space-y-3 rounded border bg-slate-50 p-4"><h2 className="font-semibold">Registration and payment</h2>{offer.payment_instructions && <p className="whitespace-pre-wrap">{offer.payment_instructions}</p>}{offer.cancellation_policy && <p><b>Cancellation:</b> {offer.cancellation_policy}</p>}{offer.refund_policy && <p><b>Refunds:</b> {offer.refund_policy}</p>}</section>
    {!offer.is_open ? <p className="rounded border border-amber-300 bg-amber-50 p-4">Seminar registration is currently closed.</p> : <form onSubmit={submit} className="rounded border p-4">{input('name', 'Your name', true)}{input('email', 'Email address', true)}{input('phone', 'Phone number', true)}{input('emergency_contact', 'Emergency contact', true)}<label className="mb-3 block font-medium">Seminar space<select className="mt-1 block w-full rounded border bg-white p-2" value={form.seat_type} onChange={e => setForm((p: any) => ({ ...p, seat_type: e.target.value }))}>{offer.allow_guest_handlers && <option value="handler">Handler space — bring a dog — ${Number(offer.handler_fee || 0).toFixed(2)}{offer.handler_spots_remaining !== null ? ` (${offer.handler_spots_remaining} left)` : ''}</option>}{offer.allow_guest_auditors && <option value="audit">Audit space — no dog — ${Number(offer.audit_fee || 0).toFixed(2)}{offer.audit_spots_remaining !== null ? ` (${offer.audit_spots_remaining} left)` : ''}</option>}</select></label>{form.seat_type === 'handler' && input('dog_name', 'Dog name')}{input('organization_name', 'Organization (optional)')}<button className="rounded bg-orange-600 px-4 py-2 text-white hover:bg-orange-700">Register for seminar</button>{msg && <p className="mt-3" aria-live="polite">{msg}</p>}</form>}
  </main>;
}
