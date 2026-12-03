'use client';

import { useState, useEffect } from 'react';
import { ReviewsSection } from '@/components/sections/ReviewsSection';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Wifi, Coffee, Wind, BedDouble, ArrowRight, Loader2, X, Minus, Plus, CalendarDays, Ban, Images } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Calendar, formatBookingDate } from '@/components/ui/Calendar';
import { useFirestoreSlice } from '@/hooks/useFirestoreSlice';
import { useAvailability, availabilityUnknownLabel } from '@/hooks/useAvailability';
import { db } from '@/lib/firebase';
import { doc, getDoc } from 'firebase/firestore';
import type { Product, Stay, RoomSeason } from '@/types';
import { toSlug } from '@/lib/slug';
import { usePageContent } from '@/hooks/usePageContent';

const FALLBACK_ROOMS: Product[] = [
  { id: 'coworker-room-1', name: 'Coworker Room 1', price: 0, category: 'rooms', description: 'Work-focused room with height-adjustable standing desk, ergonomic chair, 50" Smart TV with Netflix, in-room safe, fridge, kettle, and Patong Bay views. Hot desk at Denz Café included.', stock: null },
  { id: 'workstay-room-2', name: 'WorkStay Room 2', price: 0, category: 'rooms', description: 'Private WorkStay room with full work setup, business-grade 1000/1000 Mbps WiFi, Patong Bay views, and direct access to Denz CoWorking Café upstairs.', stock: null },
  { id: 'superior-room', name: 'Superior Room', price: 0, category: 'rooms', description: 'Our largest room with premium finishings, sweeping Patong Bay sunset views, standing desk, 50" Smart TV, and full coworking café access included.', stock: null },
];

const ROOM_FEATURES = [
  { icon: Wifi, label: '1000/1000 Mbps WiFi + backup line' },
  { icon: Coffee, label: 'Hot desk at Denz Café included' },
  { icon: Wind, label: 'Air conditioning' },
  { icon: BedDouble, label: 'Standing desk, ergonomic chair, 50" TV' },
];

const MAX_NIGHTS = 90;

function toDateValue(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function addNights(dateStr: string, nights: number): string {
  const d = new Date(dateStr + 'T12:00:00');
  d.setDate(d.getDate() + nights);
  return toDateValue(d);
}

function getEffectivePrice(room: Product, dateStr: string): number {
  if (!room.seasons?.length) return room.price;
  const d = new Date(dateStr + 'T12:00:00');
  const m = d.getMonth() + 1;
  const day = d.getDate();
  const cur = m * 100 + day;
  for (const s of room.seasons as RoomSeason[]) {
    const start = s.startMonth * 100 + s.startDay;
    const end   = s.endMonth   * 100 + s.endDay;
    const inRange = start <= end
      ? cur >= start && cur <= end
      : cur >= start || cur <= end;
    if (inRange) return s.price;
  }
  return room.price;
}

function getSeasonName(room: Product, dateStr: string): string | undefined {
  if (!room.seasons?.length) return undefined;
  const d = new Date(dateStr + 'T12:00:00');
  const m = d.getMonth() + 1;
  const day = d.getDate();
  const cur = m * 100 + day;
  for (const s of room.seasons as RoomSeason[]) {
    const start = s.startMonth * 100 + s.startDay;
    const end   = s.endMonth   * 100 + s.endDay;
    const inRange = start <= end
      ? cur >= start && cur <= end
      : cur >= start || cur <= end;
    if (inRange) return s.name;
  }
  return undefined;
}

/** Sum nightly rates across each individual night of the stay. */
function getTotalPrice(room: Product, checkInStr: string, nights: number): number {
  let total = 0;
  for (let i = 0; i < nights; i++) {
    total += getEffectivePrice(room, addNights(checkInStr, i));
  }
  return total;
}

/** Group consecutive nights sharing the same rate for display. */
function getPriceBreakdown(room: Product, checkInStr: string, nights: number): Array<{ nights: number; rate: number; seasonName?: string }> {
  const segments: Array<{ nights: number; rate: number; seasonName?: string }> = [];
  for (let i = 0; i < nights; i++) {
    const nightStr = addNights(checkInStr, i);
    const rate = getEffectivePrice(room, nightStr);
    const seasonName = getSeasonName(room, nightStr);
    const last = segments[segments.length - 1];
    if (last && last.rate === rate) {
      last.nights++;
    } else {
      segments.push({ nights: 1, rate, seasonName });
    }
  }
  return segments;
}

interface RoomPicker {
  room: Product;
  checkIn: string;
  nights: number;
  minDate: string;
}

export default function RoomsPage() {
  const router = useRouter();
  const { data: allProducts, loading, fromFirestore } = useFirestoreSlice<Product[]>(
    'products',
    FALLBACK_ROOMS,
  );
  const { stays, status: availStatus } = useAvailability() as unknown as { stays: Stay[]; status: import('@/hooks/useAvailability').AvailabilityStatus };
  const pageContent = usePageContent<{ hero?: { badge?: string; title?: string; subtitle?: string }; features?: string[] }>('rooms');
  const [roomImages, setRoomImages] = useState<Record<string, string>>({});

  const rooms = allProducts.filter((p) => p.category === 'rooms' && !p.archived);
  const displayRooms = rooms.length > 0 ? rooms : FALLBACK_ROOMS;

  // Fetch room images from product-images collection (stored separately to stay under 1MB Firestore limit)
  useEffect(() => {
    if (displayRooms.length === 0) return;
    displayRooms.forEach(room => {
      getDoc(doc(db, 'product-images', room.id)).then(snap => {
        if (snap.exists() && snap.data().image) {
          setRoomImages(prev => ({ ...prev, [room.id]: snap.data().image as string }));
        }
      }).catch(() => {});
    });
  }, [displayRooms.map(r => r.id).join(',')]);

  function getActiveStay(roomId: string): Stay | undefined {
    return stays.find(s => {
      if (s.status !== 'active' || s.roomId !== roomId) return false;
      // Only treat the stay as "currently occupied" if check-in is today or in the past.
      // Future bookings (check-in date > today) should not block the room.
      const checkIn = toDateValue(new Date(s.checkInAt));
      return checkIn <= todayStr;
    });
  }

  function stayCheckOutStr(stay: Stay): string {
    if (stay.checkOutAt) return toDateValue(new Date(stay.checkOutAt));
    // Fall back to checkInAt + nights
    const d = new Date(stay.checkInAt);
    d.setDate(d.getDate() + stay.nights);
    return toDateValue(d);
  }

  const todayStr = toDateValue(new Date());
  const [picker, setPicker] = useState<RoomPicker | null>(null);

  function openPicker(room: Product) {
    const activeStay = getActiveStay(room.id);
    const minCheckIn = activeStay ? stayCheckOutStr(activeStay) : todayStr;
    // Start the calendar on the first available date
    const checkIn = minCheckIn > todayStr ? minCheckIn : todayStr;
    setPicker({ room, checkIn, nights: 1, minDate: minCheckIn > todayStr ? minCheckIn : todayStr });
  }

  function confirmPicker() {
    if (!picker) return;
    const { room, checkIn, nights } = picker;
    const checkOut = addNights(checkIn, nights);
    const total = getTotalPrice(room, checkIn, nights);
    router.push(
      `/order?type=room-enquiry&room=${room.id}&bookingDate=${checkIn}&nights=${nights}&checkOut=${checkOut}&estimatedTotal=${total}`
    );
    setPicker(null);
  }

  return (
    <>
      {/* Header */}
      <div className="pt-24 pb-16 bg-white border-b border-ink-faint/20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <div className="max-w-2xl">
              <Badge variant="brand" className="mb-4">{pageContent.hero?.badge || 'WorkStay Rooms'}</Badge>
              <h1 className="text-4xl sm:text-5xl font-bold text-ink mb-4">
                {pageContent.hero?.title || 'CoLiving & Work-Focused Rooms'}
              </h1>
              <p className="text-ink-muted text-lg leading-relaxed">
                {pageContent.hero?.subtitle || 'Three private WorkStay rooms situated directly beneath the coworking café — the most convenient live-work setup in Phuket. Wake up, walk upstairs, and get to work. Island life, sorted.'}
              </p>
            </div>
            {fromFirestore && (
              <span className="inline-flex items-center gap-1.5 text-xs text-green-600 bg-green-50 border border-green-200 px-3 py-1.5 rounded-full font-medium mt-1 self-start">
                <span className="w-1.5 h-1.5 rounded-full bg-green-500" />
                Live from POS
              </span>
            )}
          </div>

          <div className="flex flex-wrap gap-4 mt-10">
            {(pageContent.features?.length ? pageContent.features.map((label, i) => ({ icon: ROOM_FEATURES[i % ROOM_FEATURES.length].icon, label })) : ROOM_FEATURES).map(({ icon: Icon, label }) => (
              <div key={label} className="flex items-center gap-2 bg-surface-muted border border-ink-faint/20 rounded-full px-4 py-2">
                <Icon className="w-4 h-4 text-brand" />
                <span className="text-sm font-medium text-ink-muted">{label}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Room cards */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
        {loading ? (
          <div className="flex items-center justify-center py-24 gap-3 text-ink-muted">
            <Loader2 className="w-5 h-5 animate-spin" />
            <span className="text-sm">Loading rooms…</span>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {displayRooms.map((room) => {
              const activeStay = getActiveStay(room.id);
              const availableFrom = activeStay ? stayCheckOutStr(activeStay) : null;
              const isBlocked = room.blocked === true;
              const cardPrice = getEffectivePrice(room, todayStr);
              return (
                <div
                  key={room.id}
                  className={`bg-white rounded-2xl border overflow-hidden shadow-sm transition-shadow group ${isBlocked ? 'border-ink-faint/10 opacity-60' : 'border-ink-faint/20 hover:shadow-md'}`}
                >
                  {/* Image */}
                  <Link href={`/rooms/${toSlug(room.name)}`} className="block aspect-[4/3] bg-surface-raised overflow-hidden relative">
                    {roomImages[room.id] ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={roomImages[room.id]}
                        alt={room.name}
                        className={`w-full h-full object-cover transition-transform duration-500 ${isBlocked ? 'grayscale' : 'group-hover:scale-105'}`}
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center">
                        <BedDouble className="w-12 h-12 text-ink-faint" />
                      </div>
                    )}
                    {isBlocked && (
                      <div className="absolute inset-0 flex items-center justify-center">
                        <span className="inline-flex items-center gap-1.5 bg-white/90 backdrop-blur-sm text-ink text-xs font-semibold px-3 py-1.5 rounded-full border border-ink-faint/20 shadow-sm">
                          <Ban className="w-3.5 h-3.5 text-red-500" />
                          Unavailable
                        </span>
                      </div>
                    )}
                    {!isBlocked && availStatus !== 'ok' && (
                      <div className="absolute top-3 left-3">
                        <span className="inline-flex items-center gap-1.5 bg-white/90 backdrop-blur-sm text-ink-muted text-xs font-semibold px-3 py-1.5 rounded-full shadow-sm">
                          {availabilityUnknownLabel(availStatus)}
                        </span>
                      </div>
                    )}
                    {!isBlocked && availStatus === 'ok' && availableFrom && (
                      <div className="absolute top-3 left-3">
                        <span className="inline-flex items-center gap-1.5 bg-amber-500/90 backdrop-blur-sm text-white text-xs font-semibold px-3 py-1.5 rounded-full shadow-sm">
                          <Ban className="w-3 h-3" />
                          Occupied until {formatBookingDate(availableFrom)}
                        </span>
                      </div>
                    )}
                    {(room.gallery?.length ?? 0) > 0 && (
                      <div className="absolute bottom-3 right-3">
                        <span className="inline-flex items-center gap-1 bg-black/50 backdrop-blur-sm text-white text-xs font-medium px-2 py-1 rounded-full">
                          <Images className="w-3 h-3" />
                          {(room.gallery?.length ?? 0) + 1}
                        </span>
                      </div>
                    )}
                  </Link>

                  <div className="p-6">
                    <h3 className="text-xl font-bold text-ink mb-2">{room.name}</h3>
                    <p className="text-sm text-ink-muted leading-relaxed mb-2">{room.description}</p>
                    <Link
                      href={`/rooms/${toSlug(room.name)}`}
                      className="text-xs text-brand font-medium hover:underline mb-5 inline-block"
                    >
                      More info →
                    </Link>

                    <div className="flex items-center justify-between mt-3 pt-4 border-t border-ink-faint/10">
                      <div className="flex items-baseline gap-1">
                        <span className="text-sm text-ink-muted mr-0.5">from</span>
                        <span className={`text-2xl font-bold ${isBlocked ? 'text-ink-muted' : 'text-ink'}`}>฿{cardPrice.toLocaleString()}</span>
                        <span className="text-sm text-ink-muted">/night</span>
                      </div>
                      {isBlocked ? (
                        <span className="text-sm text-ink-muted font-medium">Unavailable</span>
                      ) : (
                        <button
                          onClick={() => openPicker(room)}
                          className="flex items-center gap-1.5 bg-brand text-white px-5 py-2.5 rounded-full text-sm font-semibold hover:bg-brand-dark transition-colors cursor-pointer"
                        >
                          Enquire
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="mt-12 bg-surface-muted rounded-2xl p-6 border border-ink-faint/20 text-sm text-ink-muted">
          <strong className="text-ink">Note:</strong> Prices shown are base rates. Contact us directly for weekly or monthly rates — we offer significant discounts for longer stays. All rooms include access to the café, fast WiFi and coworking space.
        </div>
      </div>

      <ReviewsSection tag="rooms" limit={4} title="What our guests say" subtitle="Real reviews from Google." />

      {/* Night picker modal */}
      {picker && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-md"
          onClick={(e) => { if (e.target === e.currentTarget) setPicker(null); }}
        >
          <div className="bg-white/80 backdrop-blur-xl border border-white/40 rounded-2xl shadow-2xl w-full max-w-lg p-8 overflow-y-auto max-h-[95vh]">

            {/* Header */}
            <div className="flex items-start justify-between mb-6">
              <div>
                <h3 className="text-lg font-bold text-ink">{picker.room.name}</h3>
                <p className="text-sm text-ink-muted mt-0.5">How many nights?</p>
              </div>
              <button
                onClick={() => setPicker(null)}
                className="text-ink-muted hover:text-ink transition-colors -mt-1 -mr-1 p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Night counter */}
            <div className="flex items-center justify-center gap-6 my-8">
              <button
                type="button"
                onClick={() => setPicker(p => p ? { ...p, nights: Math.max(1, p.nights - 1) } : p)}
                disabled={picker.nights <= 1}
                className="w-10 h-10 rounded-full border border-ink-faint/40 flex items-center justify-center text-ink hover:bg-surface-muted disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                <Minus className="w-4 h-4" />
              </button>
              <div className="text-center">
                <span className="text-5xl font-bold text-ink">{picker.nights}</span>
                <p className="text-sm text-ink-muted mt-1">night{picker.nights !== 1 ? 's' : ''}</p>
              </div>
              <button
                type="button"
                onClick={() => setPicker(p => p ? { ...p, nights: Math.min(MAX_NIGHTS, p.nights + 1) } : p)}
                disabled={picker.nights >= MAX_NIGHTS}
                className="w-10 h-10 rounded-full border border-ink-faint/40 flex items-center justify-center text-ink hover:bg-surface-muted disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>

            {/* Estimated total */}
            {(() => {
              const total = getTotalPrice(picker.room, picker.checkIn, picker.nights);
              const breakdown = getPriceBreakdown(picker.room, picker.checkIn, picker.nights);
              return (
                <div className="bg-surface-muted rounded-xl px-5 py-4 mb-6 text-center">
                  <p className="text-xs text-ink-muted mb-1">Estimated total</p>
                  <p className="text-3xl font-bold text-ink">฿{total.toLocaleString()}</p>
                  <div className="mt-1 space-y-0.5">
                    {breakdown.map((seg, i) => (
                      <p key={i} className="text-xs text-ink-muted">
                        ฿{seg.rate.toLocaleString()} × {seg.nights} night{seg.nights !== 1 ? 's' : ''}
                        {seg.seasonName ? <span className="ml-1 text-ink-muted/70">({seg.seasonName})</span> : null}
                      </p>
                    ))}
                  </div>
                </div>
              );
            })()}

            {/* Check-in calendar */}
            <div className="mb-4">
              <p className="text-xs font-semibold uppercase tracking-widest text-ink-muted mb-2">
                Check-in date
                {picker.checkIn && (
                  <span className="normal-case font-normal ml-1.5 text-ink">
                    — {formatBookingDate(picker.checkIn)}
                  </span>
                )}
              </p>
              {picker.minDate > todayStr && (
                <div className="flex items-center gap-2 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 mb-3">
                  <Ban className="w-3.5 h-3.5 shrink-0" />
                  Currently occupied — earliest check-in is <strong className="ml-1">{formatBookingDate(picker.minDate)}</strong>
                </div>
              )}
              <Calendar
                value={picker.checkIn}
                minDate={picker.minDate}
                onChange={(v) => setPicker(p => p ? { ...p, checkIn: v } : p)}
              />
            </div>

            {/* Check-out info */}
            {picker.checkIn && (
              <div className="flex items-center gap-2 text-sm text-ink-muted bg-surface-muted rounded-xl px-4 py-3 mb-6">
                <CalendarDays className="w-4 h-4 shrink-0 text-brand" />
                <span>
                  Check-out: <strong className="text-ink">{formatBookingDate(addNights(picker.checkIn, picker.nights))}</strong>
                  <span className="text-ink-muted"> ({picker.nights} night{picker.nights !== 1 ? 's' : ''})</span>
                </span>
              </div>
            )}

            {/* Actions */}
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setPicker(null)}
                className="flex-1 py-3 rounded-full text-sm font-medium border border-ink-faint/30 text-ink-muted hover:text-ink hover:border-ink-faint/60 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmPicker}
                disabled={!picker.checkIn}
                className="flex-1 py-3 rounded-full text-sm font-semibold bg-brand text-white hover:bg-brand-dark transition-colors flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                Continue to enquire
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>

          </div>
        </div>
      )}
    </>
  );
}
