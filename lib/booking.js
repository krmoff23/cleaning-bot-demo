// Stand-in for the company's PHP booking API.
// In production these two functions become HTTP calls, e.g.
//   GET  {BOOKING_API_URL}/slots?city=...&date=...
//   POST {BOOKING_API_URL}/bookings
// The bot only sees what these functions return, so swapping the mock for
// the real API changes nothing else.

const CITIES = ["Austin", "Denver", "Raleigh"];
const DAY_SLOTS = ["09:00", "12:00", "15:00"];
const requests = [];

// Deterministic "busy" pattern so the demo looks realistic and repeatable.
function isBusy(city, date, time) {
  const key = `${city}|${date}|${time}`;
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 3 === 0;
}

export function getFreeSlots({ city, date }) {
  if (!CITIES.includes(city)) {
    return { ok: false, error: `We don't work in ${city}. Cities: ${CITIES.join(", ")}.` };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) {
    return { ok: false, error: "Date must be YYYY-MM-DD." };
  }
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  if (day === 0) return { ok: true, city, date, free: [], note: "We are closed on Sundays." };
  const free = DAY_SLOTS.filter((t) => !isBusy(city, date, t));
  return { ok: true, city, date, free };
}

export function createBookingRequest({ name, phone, city, date, time, service, bedrooms, notes }) {
  const slots = getFreeSlots({ city, date });
  if (!slots.ok) return slots;
  if (!slots.free.includes(time)) {
    return { ok: false, error: `${time} on ${date} is not free. Free: ${slots.free.join(", ") || "none"}.` };
  }
  const id = `REQ-${1000 + requests.length + 1}`;
  const req = { id, name, phone, city, date, time, service, bedrooms, notes: notes ?? "", status: "pending_confirmation" };
  requests.push(req);
  return { ok: true, request_id: id, status: req.status, message: "A manager will confirm by phone within 1 hour." };
}

export { CITIES };
