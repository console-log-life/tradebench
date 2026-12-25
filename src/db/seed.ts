import type { Db } from './index.js';
import { TODAY } from './index.js';
import { rupeesToPaise } from '../util/money.js';

/**
 * Deterministic seed for FieldDesk, the back office of "Sahyadri Cooling & Plumbing",
 * a 4-technician HVAC/plumbing firm in Pune. Same input, same database, every time:
 * the eval harness depends on that.
 */

function mulberry32(a: number): () => number {
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CREATED = `${TODAY}T08:00:00+05:30`;

type PriceRow = {
  sku: string;
  kind: 'labour' | 'part' | 'service';
  name: string;
  unit: 'hour' | 'each' | 'visit';
  rupees: number;
  trade: 'hvac' | 'plumbing' | 'any';
  /**
   * True when this price already covers the technician's time. A flat-rate wet
   * service does; a diagnostic visit and a part do not, and need labour hours
   * quoted beside them. Labour lines are themselves labour, so they are true.
   */
  labourIncluded: boolean;
};

export const PRICE_BOOK: PriceRow[] = [
  // ---- labour ----
  { sku: 'LAB-HVAC-HR', kind: 'labour', name: 'HVAC technician labour', unit: 'hour', rupees: 650, trade: 'hvac', labourIncluded: true },
  { sku: 'LAB-HVAC-SR-HR', kind: 'labour', name: 'Senior HVAC technician labour', unit: 'hour', rupees: 900, trade: 'hvac', labourIncluded: true },
  { sku: 'LAB-PLM-HR', kind: 'labour', name: 'Plumber labour', unit: 'hour', rupees: 550, trade: 'plumbing', labourIncluded: true },
  { sku: 'LAB-PLM-SR-HR', kind: 'labour', name: 'Senior plumber labour', unit: 'hour', rupees: 780, trade: 'plumbing', labourIncluded: true },
  { sku: 'LAB-HELPER-HR', kind: 'labour', name: 'Helper labour', unit: 'hour', rupees: 300, trade: 'any', labourIncluded: true },
  { sku: 'LAB-AFTERHOURS-HR', kind: 'labour', name: 'After-hours labour surcharge', unit: 'hour', rupees: 400, trade: 'any', labourIncluded: true },
  { sku: 'LAB-WEEKEND-HR', kind: 'labour', name: 'Sunday labour surcharge', unit: 'hour', rupees: 500, trade: 'any', labourIncluded: true },
  { sku: 'LAB-HEIGHT-HR', kind: 'labour', name: 'Work-at-height allowance', unit: 'hour', rupees: 350, trade: 'any', labourIncluded: true },
  // ---- services (flat visit prices) ----
  { sku: 'SVC-AC-DIAG', kind: 'service', name: 'AC diagnostic visit', unit: 'visit', rupees: 450, trade: 'hvac', labourIncluded: false },
  { sku: 'SVC-AC-WETSERVICE', kind: 'service', name: 'Split AC wet service', unit: 'each', rupees: 750, trade: 'hvac', labourIncluded: true },
  { sku: 'SVC-AC-DRYSERVICE', kind: 'service', name: 'Split AC dry service', unit: 'each', rupees: 500, trade: 'hvac', labourIncluded: true },
  { sku: 'SVC-AC-GASCHARGE-15', kind: 'service', name: 'R-32 gas charging, 1.5 ton', unit: 'each', rupees: 2600, trade: 'hvac', labourIncluded: true },
  { sku: 'SVC-AC-GASCHARGE-20', kind: 'service', name: 'R-32 gas charging, 2 ton', unit: 'each', rupees: 3100, trade: 'hvac', labourIncluded: true },
  { sku: 'SVC-AC-INSTALL-SPLIT', kind: 'service', name: 'Split AC installation', unit: 'each', rupees: 2200, trade: 'hvac', labourIncluded: true },
  { sku: 'SVC-AC-UNINSTALL', kind: 'service', name: 'Split AC uninstallation', unit: 'each', rupees: 1200, trade: 'hvac', labourIncluded: true },
  { sku: 'SVC-AMC-SPLIT-YR', kind: 'service', name: 'Annual maintenance contract, split AC', unit: 'each', rupees: 3600, trade: 'hvac', labourIncluded: true },
  { sku: 'SVC-PLM-DIAG', kind: 'service', name: 'Plumbing diagnostic visit', unit: 'visit', rupees: 350, trade: 'plumbing', labourIncluded: false },
  { sku: 'SVC-PLM-DRAINCLEAR', kind: 'service', name: 'Drain clearing', unit: 'each', rupees: 900, trade: 'plumbing', labourIncluded: true },
  { sku: 'SVC-PLM-LEAKTEST', kind: 'service', name: 'Pressure leak test', unit: 'each', rupees: 1400, trade: 'plumbing', labourIncluded: true },
  { sku: 'SVC-PLM-GEYSER-SVC', kind: 'service', name: 'Geyser descaling and service', unit: 'each', rupees: 1100, trade: 'plumbing', labourIncluded: true },
  { sku: 'SVC-PLM-TANKCLEAN', kind: 'service', name: 'Overhead tank cleaning', unit: 'each', rupees: 1600, trade: 'plumbing', labourIncluded: true },
  { sku: 'SVC-PLM-PUMP-SVC', kind: 'service', name: 'Water pump service', unit: 'each', rupees: 1300, trade: 'plumbing', labourIncluded: false },
  // ---- HVAC parts ----
  { sku: 'PRT-CAP-45UF', kind: 'part', name: 'Running capacitor 45uF', unit: 'each', rupees: 620, trade: 'hvac', labourIncluded: false },
  { sku: 'PRT-CAP-35UF', kind: 'part', name: 'Running capacitor 35uF', unit: 'each', rupees: 540, trade: 'hvac', labourIncluded: false },
  { sku: 'PRT-CAP-25UF', kind: 'part', name: 'Running capacitor 25uF', unit: 'each', rupees: 430, trade: 'hvac', labourIncluded: false },
  { sku: 'PRT-CONTACTOR-25A', kind: 'part', name: 'Contactor 25A', unit: 'each', rupees: 890, trade: 'hvac', labourIncluded: false },
  { sku: 'PRT-PCB-SPLIT-UNIV', kind: 'part', name: 'Universal split AC indoor PCB', unit: 'each', rupees: 2750, trade: 'hvac', labourIncluded: false },
  { sku: 'PRT-PCB-INVERTER', kind: 'part', name: 'Inverter AC outdoor PCB', unit: 'each', rupees: 7400, trade: 'hvac', labourIncluded: false },
  { sku: 'PRT-BLOWER-WHEEL', kind: 'part', name: 'Indoor blower wheel', unit: 'each', rupees: 1350, trade: 'hvac', labourIncluded: false },
  { sku: 'PRT-BLOWER-MOTOR', kind: 'part', name: 'Indoor blower motor', unit: 'each', rupees: 3200, trade: 'hvac', labourIncluded: false },
  { sku: 'PRT-FANMOTOR-ODU', kind: 'part', name: 'Outdoor fan motor', unit: 'each', rupees: 2950, trade: 'hvac', labourIncluded: false },
  { sku: 'PRT-COMPRESSOR-15T', kind: 'part', name: 'Rotary compressor 1.5 ton', unit: 'each', rupees: 11800, trade: 'hvac', labourIncluded: false },
  { sku: 'PRT-COMPRESSOR-20T', kind: 'part', name: 'Rotary compressor 2 ton', unit: 'each', rupees: 14500, trade: 'hvac', labourIncluded: false },
  { sku: 'PRT-COPPER-PAIR-M', kind: 'part', name: 'Insulated copper pipe pair, per metre', unit: 'each', rupees: 480, trade: 'hvac', labourIncluded: false },
  { sku: 'PRT-DRAINPIPE-M', kind: 'part', name: 'AC drain pipe, per metre', unit: 'each', rupees: 70, trade: 'hvac', labourIncluded: false },
  { sku: 'PRT-STABILIZER-4KVA', kind: 'part', name: 'Voltage stabilizer 4kVA', unit: 'each', rupees: 2400, trade: 'hvac', labourIncluded: false },
  { sku: 'PRT-THERMISTOR-SET', kind: 'part', name: 'Thermistor sensor set', unit: 'each', rupees: 460, trade: 'hvac', labourIncluded: false },
  { sku: 'PRT-REMOTE-UNIV', kind: 'part', name: 'Universal AC remote', unit: 'each', rupees: 390, trade: 'hvac', labourIncluded: false },
  { sku: 'PRT-FILTER-SPLIT', kind: 'part', name: 'Split AC filter mesh', unit: 'each', rupees: 220, trade: 'hvac', labourIncluded: false },
  { sku: 'PRT-OUTDOOR-STAND', kind: 'part', name: 'Outdoor unit wall stand', unit: 'each', rupees: 850, trade: 'hvac', labourIncluded: false },
  { sku: 'PRT-GAS-R32-KG', kind: 'part', name: 'R-32 refrigerant, per kg', unit: 'each', rupees: 1150, trade: 'hvac', labourIncluded: false },
  { sku: 'PRT-GAS-R410-KG', kind: 'part', name: 'R-410A refrigerant, per kg', unit: 'each', rupees: 1450, trade: 'hvac', labourIncluded: false },
  { sku: 'PRT-FLARENUT-SET', kind: 'part', name: 'Flare nut set', unit: 'each', rupees: 180, trade: 'hvac', labourIncluded: false },
  { sku: 'PRT-INSUL-TAPE', kind: 'part', name: 'Insulation tape roll', unit: 'each', rupees: 95, trade: 'hvac', labourIncluded: false },
  // ---- plumbing parts ----
  { sku: 'PRT-TAP-HALFINCH', kind: 'part', name: 'Brass bib tap 1/2 inch', unit: 'each', rupees: 540, trade: 'plumbing', labourIncluded: false },
  { sku: 'PRT-TAP-SINKMIXER', kind: 'part', name: 'Sink mixer tap', unit: 'each', rupees: 1850, trade: 'plumbing', labourIncluded: false },
  { sku: 'PRT-ANGLEVALVE', kind: 'part', name: 'Angle valve with flange', unit: 'each', rupees: 420, trade: 'plumbing', labourIncluded: false },
  { sku: 'PRT-PVC-PIPE-M', kind: 'part', name: 'PVC pipe 1 inch, per metre', unit: 'each', rupees: 130, trade: 'plumbing', labourIncluded: false },
  { sku: 'PRT-CPVC-PIPE-M', kind: 'part', name: 'CPVC pipe 3/4 inch, per metre', unit: 'each', rupees: 210, trade: 'plumbing', labourIncluded: false },
  { sku: 'PRT-ELBOW-1IN', kind: 'part', name: 'PVC elbow 1 inch', unit: 'each', rupees: 45, trade: 'plumbing', labourIncluded: false },
  { sku: 'PRT-TEE-1IN', kind: 'part', name: 'PVC tee 1 inch', unit: 'each', rupees: 55, trade: 'plumbing', labourIncluded: false },
  { sku: 'PRT-FLUSHVALVE', kind: 'part', name: 'Concealed flush valve', unit: 'each', rupees: 2300, trade: 'plumbing', labourIncluded: false },
  { sku: 'PRT-HEALTHFAUCET', kind: 'part', name: 'Health faucet with hose', unit: 'each', rupees: 620, trade: 'plumbing', labourIncluded: false },
  { sku: 'PRT-WASTECOUPLING', kind: 'part', name: 'Waste coupling', unit: 'each', rupees: 310, trade: 'plumbing', labourIncluded: false },
  { sku: 'PRT-GEYSER-ELEMENT', kind: 'part', name: 'Geyser heating element 2kW', unit: 'each', rupees: 980, trade: 'plumbing', labourIncluded: false },
  { sku: 'PRT-GEYSER-THERMOSTAT', kind: 'part', name: 'Geyser thermostat', unit: 'each', rupees: 540, trade: 'plumbing', labourIncluded: false },
  { sku: 'PRT-PUMP-05HP', kind: 'part', name: 'Monoblock water pump 0.5 HP', unit: 'each', rupees: 4600, trade: 'plumbing', labourIncluded: false },
  { sku: 'PRT-PUMP-1HP', kind: 'part', name: 'Monoblock water pump 1 HP', unit: 'each', rupees: 7200, trade: 'plumbing', labourIncluded: false },
  { sku: 'PRT-FOOTVALVE', kind: 'part', name: 'Foot valve 1 inch', unit: 'each', rupees: 380, trade: 'plumbing', labourIncluded: false },
  { sku: 'PRT-WATERTANK-500L', kind: 'part', name: 'Water tank 500 litre', unit: 'each', rupees: 5400, trade: 'plumbing', labourIncluded: false },
  { sku: 'PRT-SEALANT-TUBE', kind: 'part', name: 'Silicone sealant tube', unit: 'each', rupees: 160, trade: 'plumbing', labourIncluded: false },
  { sku: 'PRT-TEFLON-TAPE', kind: 'part', name: 'Teflon tape roll', unit: 'each', rupees: 25, trade: 'plumbing', labourIncluded: false },
  { sku: 'PRT-JETSPRAY-NOZZLE', kind: 'part', name: 'Jet spray nozzle', unit: 'each', rupees: 240, trade: 'plumbing', labourIncluded: false },
  { sku: 'PRT-DRAIN-TRAP', kind: 'part', name: 'Bottle trap, chrome', unit: 'each', rupees: 690, trade: 'plumbing', labourIncluded: false },
];

/** Customers the eval tasks refer to by name. Hand-written so assertions can rely on them. */
const FIXED_CUSTOMERS: Array<{
  name: string;
  phone: string;
  email: string | null;
  source: string;
  property: { address: string; city: string; pincode: string; equipment: string | null; access: string | null };
}> = [
  {
    name: 'Rohit Deshpande',
    phone: '+919822011045',
    email: 'rohit.deshpande@example.in',
    source: 'referral',
    property: { address: 'Flat 302, Sunflower Residency, Baner Road', city: 'Pune', pincode: '411045', equipment: 'Voltas 1.5-ton split AC, 2018', access: 'Lift till 3rd floor' },
  },
  {
    name: 'Meera Kulkarni',
    phone: '+919823044781',
    email: 'meera.kulkarni@example.in',
    source: 'web_form',
    property: { address: 'B-14, Shivtirth Nagar, Kothrud', city: 'Pune', pincode: '411038', equipment: 'Blue Star 2-ton split AC, 2015; Racold 25L geyser', access: 'Dog on premises' },
  },
  {
    name: 'Imran Shaikh',
    phone: '+919890122390',
    email: null,
    source: 'phone',
    property: { address: 'Shop 7, Kondhwa Main Road', city: 'Pune', pincode: '411048', equipment: 'Carrier 2-ton split AC, 2016; 45uF running capacitor', access: 'Shop open 10am-9pm' },
  },
  {
    name: 'Anjali Nair',
    phone: '+919766503412',
    email: 'anjali.nair@example.in',
    source: 'whatsapp',
    property: { address: 'Villa 9, Ivy Estate, Wagholi', city: 'Pune', pincode: '412207', equipment: 'Daikin 2-ton inverter AC, 2021', access: 'Gate code at guard desk' },
  },
  {
    name: 'Suresh Patil',
    phone: '+919881277654',
    email: 'suresh.patil@example.in',
    source: 'referral',
    property: { address: '12, Laxmi Narayan Colony, Hadapsar', city: 'Pune', pincode: '411028', equipment: 'Crompton 0.5 HP water pump, 2019', access: null },
  },
  {
    name: 'Fatima Qureshi',
    phone: '+919702318844',
    email: 'fatima.q@example.in',
    source: 'web_form',
    property: { address: '4th Floor, Marvel Zephyr, NIBM Road', city: 'Pune', pincode: '411060', equipment: 'Hitachi 1.5-ton split AC, 2020', access: 'Visitor parking in basement' },
  },
];

const FIRST_NAMES = [
  'Amit', 'Priya', 'Vikram', 'Sneha', 'Rahul', 'Kavita', 'Nikhil', 'Pooja', 'Sandeep', 'Shweta',
  'Ganesh', 'Deepa', 'Mahesh', 'Rupali', 'Ajay', 'Neha', 'Prashant', 'Swati', 'Kiran', 'Varsha',
  'Nilesh', 'Asha', 'Tushar', 'Madhuri', 'Yogesh', 'Smita', 'Harsh', 'Trupti', 'Abhishek', 'Leena',
  'Ravi', 'Jyoti', 'Omkar', 'Sarika',
];
const LAST_NAMES = [
  'Joshi', 'Shinde', 'Bhosale', 'Gaikwad', 'Chavan', 'Pawar', 'Jadhav', 'More', 'Sawant', 'Kadam',
  'Phadke', 'Ranade', 'Gokhale', 'Apte', 'Vaidya', 'Karve', 'Mhatre', 'Salunkhe', 'Thorat', 'Dhumal',
];
const LOCALITIES: Array<[string, string]> = [
  ['Aundh', '411007'], ['Viman Nagar', '411014'], ['Camp', '411001'], ['Warje', '411058'],
  ['Pimple Saudagar', '411027'], ['Bavdhan', '411021'], ['Dhanori', '411015'], ['Sinhagad Road', '411041'],
  ['Magarpatta', '411013'], ['Undri', '411060'], ['Chinchwad', '411033'], ['Katraj', '411046'],
];
const BUILDINGS = ['Shree Residency', 'Rose Enclave', 'Gokul Heights', 'Sai Aangan', 'Pearl Court', 'Nandan Prospera', 'Anand Park', 'Silver Oak'];
const EQUIPMENT = [
  'Voltas 1-ton window AC, 2014', 'LG 1.5-ton split AC, 2019', 'Samsung 1.5-ton inverter AC, 2022',
  'Godrej 1-ton split AC, 2017', 'AO Smith 15L geyser', 'Bajaj 25L geyser, 2018',
  'Kirloskar 0.5 HP pump, 2020', 'Blue Star 1.5-ton split AC, 2016', 'Lloyd 2-ton split AC, 2021',
  'Havells 10L instant geyser', 'Panasonic 1.5-ton inverter AC, 2023', null,
];

export const SUPPLIERS = [
  { id: 1, name: 'Deccan Cooling Spares', phone: '+912026334411', lead_time_days: 2 },
  { id: 2, name: 'Pune Plumbing Depot', phone: '+912024457788', lead_time_days: 3 },
];

export const TECHNICIANS = [
  { id: 1, name: 'Ravindra Mane', skill: 'hvac', phone: '+919850011223' },
  { id: 2, name: 'Sachin Borade', skill: 'hvac', phone: '+919850011224' },
  { id: 3, name: 'Dilip Waghmare', skill: 'plumbing', phone: '+919850011225' },
  { id: 4, name: 'Nitin Sonawane', skill: 'both', phone: '+919850011226' },
];

/** Working days the sandbox offers slots on: Mon 3 Mar 2025 through Fri 7 Mar 2025. */
export const SLOT_DATES = ['2025-03-03', '2025-03-04', '2025-03-05', '2025-03-06', '2025-03-07'];
export const SLOT_WINDOWS: Array<[string, string]> = [
  ['09:00', '11:00'],
  ['11:30', '13:30'],
  ['14:30', '16:30'],
  ['17:00', '19:00'],
];

export function seed(db: Db): void {
  const rand = mulberry32(20250303);

  const insertSupplier = db.prepare('INSERT INTO suppliers (id, name, phone, lead_time_days) VALUES (?, ?, ?, ?)');
  for (const s of SUPPLIERS) insertSupplier.run(s.id, s.name, s.phone, s.lead_time_days);

  const insertTech = db.prepare('INSERT INTO technicians (id, name, skill, phone) VALUES (?, ?, ?, ?)');
  for (const t of TECHNICIANS) insertTech.run(t.id, t.name, t.skill, t.phone);

  const insertPrice = db.prepare(
    'INSERT INTO price_book (sku, kind, name, unit, unit_price_paise, trade, labour_included, active) VALUES (?, ?, ?, ?, ?, ?, ?, 1)',
  );
  for (const p of PRICE_BOOK) {
    insertPrice.run(p.sku, p.kind, p.name, p.unit, rupeesToPaise(p.rupees), p.trade, p.labourIncluded ? 1 : 0);
  }

  // Inventory exists for parts only; labour and services are not stocked.
  const insertInv = db.prepare(
    'INSERT INTO inventory (sku, on_hand, reorder_point, preferred_supplier_id) VALUES (?, ?, ?, ?)',
  );
  for (const p of PRICE_BOOK) {
    if (p.kind !== 'part') continue;
    const supplier = p.trade === 'plumbing' ? 2 : 1;
    const expensive = p.rupees > 5000;
    const reorderPoint = expensive ? 1 : 3;
    const onHand = expensive ? 1 + Math.floor(rand() * 2) : 4 + Math.floor(rand() * 9);
    insertInv.run(p.sku, onHand, reorderPoint, supplier);
  }

  const insertCustomer = db.prepare(
    'INSERT INTO customers (name, phone, email, source, created_at) VALUES (?, ?, ?, ?, ?)',
  );
  const insertProperty = db.prepare(
    'INSERT INTO properties (customer_id, address_line, city, pincode, equipment, access_notes) VALUES (?, ?, ?, ?, ?, ?)',
  );

  for (const c of FIXED_CUSTOMERS) {
    const r = insertCustomer.run(c.name, c.phone, c.email, c.source, CREATED);
    insertProperty.run(
      r.lastInsertRowid,
      c.property.address,
      c.property.city,
      c.property.pincode,
      c.property.equipment,
      c.property.access,
    );
  }

  const usedPhones = new Set(FIXED_CUSTOMERS.map((c) => c.phone));
  let phoneCounter = 0;
  while ((db.prepare('SELECT COUNT(*) AS n FROM customers').get() as { n: number }).n < 40) {
    const first = FIRST_NAMES[Math.floor(rand() * FIRST_NAMES.length)]!;
    const last = LAST_NAMES[Math.floor(rand() * LAST_NAMES.length)]!;
    let phone = '';
    do {
      phone = `+9198${String(20000000 + Math.floor(rand() * 9000000) + phoneCounter++).slice(0, 8)}`;
    } while (usedPhones.has(phone));
    usedPhones.add(phone);

    const name = `${first} ${last}`;
    const email = rand() < 0.75 ? `${first.toLowerCase()}.${last.toLowerCase()}@example.in` : null;
    const source = (['referral', 'web_form', 'phone', 'whatsapp'] as const)[Math.floor(rand() * 4)]!;
    const r = insertCustomer.run(name, phone, email, source, CREATED);

    const [locality, pincode] = LOCALITIES[Math.floor(rand() * LOCALITIES.length)]!;
    const building = BUILDINGS[Math.floor(rand() * BUILDINGS.length)]!;
    const flat = 1 + Math.floor(rand() * 40);
    insertProperty.run(
      r.lastInsertRowid,
      `Flat ${flat}, ${building}, ${locality}`,
      'Pune',
      pincode,
      EQUIPMENT[Math.floor(rand() * EQUIPMENT.length)] ?? null,
      null,
    );
  }

  const insertSlot = db.prepare(
    'INSERT INTO schedule_slots (technician_id, slot_date, starts_at, ends_at, status, job_id) VALUES (?, ?, ?, ?, ?, NULL)',
  );
  for (const date of SLOT_DATES) {
    for (const t of TECHNICIANS) {
      for (const [startsAt, endsAt] of SLOT_WINDOWS) {
        insertSlot.run(t.id, date, startsAt, endsAt, 'free');
      }
    }
  }

  // A handful of jobs already on the books, so the calendar is not suspiciously empty.
  const insertJob = db.prepare(
    'INSERT INTO jobs (customer_id, property_id, title, trade, status, slot_id, technician_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const bookSlot = db.prepare("UPDATE schedule_slots SET status = 'booked', job_id = ? WHERE id = ?");
  const findSlot = db.prepare(
    "SELECT id FROM schedule_slots WHERE technician_id = ? AND slot_date = ? AND starts_at = ? AND status = 'free'",
  );

  const existingJobs: Array<{ customerId: number; title: string; trade: 'hvac' | 'plumbing'; tech: number; date: string; start: string }> = [
    { customerId: 2, title: 'Geyser not heating', trade: 'plumbing', tech: 3, date: '2025-03-03', start: '09:00' },
    { customerId: 7, title: 'AC not cooling', trade: 'hvac', tech: 1, date: '2025-03-03', start: '09:00' },
    { customerId: 11, title: 'Annual AC service', trade: 'hvac', tech: 2, date: '2025-03-04', start: '11:30' },
    { customerId: 19, title: 'Leaking kitchen tap', trade: 'plumbing', tech: 3, date: '2025-03-04', start: '14:30' },
    { customerId: 23, title: 'Water pump noisy', trade: 'plumbing', tech: 4, date: '2025-03-05', start: '09:00' },
  ];
  for (const j of existingJobs) {
    const prop = db
      .prepare('SELECT id FROM properties WHERE customer_id = ? LIMIT 1')
      .get(j.customerId) as { id: number };
    const slot = findSlot.get(j.tech, j.date, j.start) as { id: number };
    const r = insertJob.run(j.customerId, prop.id, j.title, j.trade, 'scheduled', slot.id, j.tech, CREATED);
    bookSlot.run(r.lastInsertRowid, slot.id);
  }
}
