/**
 * Pure-logic tests for the new tracking + data-io helpers (no DB needed).
 * Run: npm run test:features
 */
import { haversineMeters, bearingDeg, projectPoint, deadReckon } from "../src/lib/tracking/geo.ts";
import { buildTemplateWorkbook } from "../src/lib/dataio/engine.ts";
import { getEntity } from "../src/lib/dataio/registry.ts";
import { amountIn, dateIn, readByRules } from "../server/ai/context.ts";
import { parseJsonLoose } from "../server/ai/llm.ts";
import { nextDue } from "../server/recurring.ts";
import { depreciationSchedule } from "../server/business_misc.ts";
import { waNumber } from "../src/lib/share.ts";
import { installmentSchedule } from "../server/partnerships.ts";
import { bucketTotals, kindOf } from "../src/lib/khataKinds.ts";
import { priceAt, rateAt, litresFromText, trustedLitres, FALLBACK_DIESEL, parseDieselPage } from "../server/fuel_price.ts";
import { splitDescription, workOf } from "../server/workshop.ts";

let failures = 0;
function ok(name: string, cond: boolean, extra?: unknown) {
  console.log(`  ${cond ? "PASS" : "FAIL"}  ${name}`);
  if (!cond) {
    failures++;
    if (extra !== undefined) console.log("        ", extra);
  }
}
const approx = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;

console.log("geo helpers");
{
  const karachi = { lat: 24.8607, lng: 67.0011 };
  const lahore = { lat: 31.5204, lng: 74.3587 };

  const d = haversineMeters(karachi, lahore) / 1000;
  ok("Karachi→Lahore ≈ 1020 km (great circle)", approx(d, 1020, 40), `${d.toFixed(0)} km`);

  const brg = bearingDeg(karachi, lahore);
  ok("bearing Karachi→Lahore is NE (30–70°)", brg > 30 && brg < 70, brg.toFixed(1));

  // project 100 km due east from a point, distance back should match
  const p = projectPoint(karachi, 90, 100_000);
  const back = haversineMeters(karachi, p) / 1000;
  ok("projectPoint 100 km east returns ~100 km away", approx(back, 100, 1), `${back.toFixed(2)} km`);
  ok("projectPoint due east increases longitude", p.lng > karachi.lng);

  // dead reckoning: 80 km/h for 15 min ≈ 20 km
  const last = { lat: 30, lng: 70, speedKmh: 80, headingDeg: 90, at: new Date(Date.now() - 15 * 60_000) };
  const dr = deadReckon(last, new Date());
  ok("deadReckon returns an estimate when moving", !!dr);
  ok("deadReckon ~20 km after 15 min @ 80 km/h", !!dr && approx(dr.distanceMeters / 1000, 20, 1), dr?.distanceMeters);

  // stationary vehicle => no projection
  const still = deadReckon({ ...last, speedKmh: 0 }, new Date());
  ok("deadReckon returns null when speed = 0", still === null);

  // very old fix => capped at the 45 min window (80 km/h * 0.75 h = 60 km)
  const old = deadReckon(
    { lat: 30, lng: 70, speedKmh: 80, headingDeg: 90, at: new Date(Date.now() - 5 * 3600_000) },
    new Date()
  );
  ok("deadReckon caps long gaps", !!old && old.capped && old.distanceMeters / 1000 <= 61, old?.distanceMeters);
  ok("deadReckon reports method + uncertainty", !!old && old.method === "heading" && old.uncertaintyMeters > 0);

  // route-aware projection: last fix near a straight N-S path => estimate stays on it
  const path = [{ lat: 30, lng: 70 }, { lat: 31, lng: 70 }];
  const routed = deadReckon(
    { lat: 30.1, lng: 70.02, speedKmh: 60, headingDeg: 10, at: new Date(Date.now() - 10 * 60_000) },
    new Date(),
    { path }
  );
  ok("deadReckon uses route when a path is given", !!routed && routed.method === "route");
  ok("route estimate hugs the corridor (lng ~= 70)", !!routed && Math.abs(routed.lng - 70) < 0.05, routed?.lng);
}

console.log("data-io template");
{
  const v = getEntity("vehicles");
  ok("registry has 'vehicles'", !!v);
  const wb = buildTemplateWorkbook(v!);
  const data = wb.getWorksheet("Data");
  const info = wb.getWorksheet("Instructions");
  ok("template has Data + Instructions sheets", !!data && !!info);
  const headers: string[] = [];
  data!.getRow(1).eachCell((c) => headers.push(String(c.value)));
  ok("Data header includes 'Vehicle Number'", headers.includes("Vehicle Number"));
  ok("every non-readonly field has a header column", headers.length === v!.fields.filter((f) => !f.readonly).length);
}

console.log("AI Accountant — reading without AI");
{
  ok("25 hazar = 25,000", amountIn("diesel 25 hazar") === 25000);
  ok("1.5 lakh = 150,000", amountIn("1.5 lakh mile") === 150000);
  ok("2,50,000 (Pakistani commas) = 250,000", amountIn("2,50,000") === 250000);
  ok("a year is not an amount", amountIn("2026 ka kiraya 5000") === 5000);
  ok("aaj = today", dateIn("aaj diye", "2026-10-04") === "2026-10-04");
  ok("kal = yesterday", dateIn("kal mile", "2026-10-04") === "2026-10-03");
  ok("03/10/2026 is day first", dateIn("03/10/2026", "2026-10-04") === "2026-10-03");
  ok("3.5 lakh is money, not a date", dateIn("3.5 lakh received", "2026-10-04") === null);
  const dir: any = { trucks: [{ id: 1, plate: "TLE730", registration: "TLE-730" }], parties: [{ id: 5, name: "Haji Akbar Goods", norm: "akbar goods" }], booksStart: "2025-07-01", lockedThrough: null, today: "2026-10-04" };
  const [a1] = readByRules(dir, "TLE-730 ko 500 toll diya");
  ok("plate digits are not the amount", a1?.amount === 500, a1);
  ok("toll on a truck = Out, kind toll", a1?.direction === "Out" && a1?.kind === "toll" && a1?.plate === "TLE-730", a1);
  const [a2] = readByRules(dir, "akbar goods se 2 lakh online mile kal");
  ok("money from a party = In, online, matched by name", a2?.direction === "In" && a2?.method === "Online" && a2?.party === "Haji Akbar Goods" && a2?.amount === 200000, a2);
  ok("one line per entry", readByRules(dir, "TLE-730 diesel 1000 diye\nghar ke liye 2000 kharcha").length === 2);
  ok("AI reply with fences and words is parsed", parseJsonLoose('Sure:\n```json\n{"rows":[{"d":"a}b"}]}\n```').rows[0].d === "a}b");
}

console.log("business tools");
{
  ok("monthly on the 31st stays at the month's end", nextDue("2026-01-31", "monthly", 31) === "2026-02-28" && nextDue("2026-02-28", "monthly", 31) === "2026-03-31");
  ok("weekly is 7 days on", nextDue("2026-10-06", "weekly") === "2026-10-13");
  ok("quarterly and yearly", nextDue("2026-10-06", "quarterly", 6) === "2027-01-06" && nextDue("2026-10-06", "yearly", 6) === "2027-10-06");
  const sch = depreciationSchedule({ cost: 10000000, method: "reducing", ratePercent: 15, usefulLifeYears: null, salvage: 0, start: "2024-01-15" }, new Date("2026-10-06T12:00:00"));
  ok("first year charged for the months owned (Jan–Jun = 6)", sch[0]?.fy === "2023-24" && sch[0]?.charge === 750000, sch[0]);
  ok("reducing balance on the written-down value", sch[1]?.charge === 1387500 && sch.length === 4, sch);
  const sl = depreciationSchedule({ cost: 1200000, method: "straight", ratePercent: null, usefulLifeYears: 4, salvage: 0, start: "2025-07-01" }, new Date("2026-10-06T12:00:00"));
  ok("straight line = cost / years", sl[0]?.charge === 300000 && sl[1]?.charge === 300000, sl);
  ok("phone 0300-1234567 → 923001234567", waNumber("0300-1234567") === "923001234567" && waNumber("+92 300 1234567") === "923001234567" && waNumber("12") === null);
}

console.log("lease-to-own instalments");
{
  // 1,000,000 to pay, 300,000 a month from 10 July 2026; 450,000 recovered so far; today 15 September
  const p = installmentSchedule({ opening: 1000000, recovered: 450000, amount: 300000, day: null, start: "2026-07-10" }, "2026-09-15")!;
  ok("4 instalments, the last one smaller", p.count === 4 && p.rows[3].amount === 100000, p.rows);
  ok("due on the 10th of each month", p.rows.map((r) => r.due).join() === "2026-07-10,2026-08-10,2026-09-10,2026-10-10");
  ok("what was recovered fills the oldest first", p.rows[0].status === "paid" && p.rows[1].status === "part" && p.rows[1].paid === 150000 && p.rows[2].status === "overdue" && p.rows[3].status === "upcoming", p.rows);
  ok("overdue = due by today − recovered", p.dueByToday === 900000 && p.overdue === 450000 && p.overdueCount === 2 && p.ahead === 0);
  ok("next is what is left of the oldest unpaid", p.next?.no === 2 && p.next?.amount === 150000 && p.next?.due === "2026-08-10");
  const q = installmentSchedule({ opening: 600000, recovered: 400000, amount: 200000, day: 31, start: "2026-01-31" }, "2026-02-15")!;
  ok("the 31st falls on the month's last day", q.rows[1].due === "2026-02-28" && q.rows[2].due === "2026-03-31");
  ok("ahead of the plan", q.overdue === 0 && q.ahead === 200000 && q.paidCount === 2);
  ok("no plan → no schedule", installmentSchedule({ opening: 500000, recovered: 0, amount: null, day: null, start: null }, "2026-10-10") === null);
}

console.log("truck khata: what the money is");
{
  // 500,000 kiraya, 130,000 diesel, 60,000 taken for home, 200,000 safi bachat taken out
  const t = bucketTotals([
    { category: "Freight", received: 500000, paid: 0 },
    { category: "Diesel", received: 0, paid: 130000 },
    { category: "Shakhsi", received: 0, paid: 60000 },
    { category: "SafiBachat", received: 0, paid: 200000 },
  ]);
  ok("the truck's profit leaves out money for home and safi bachat", t.income === 500000 && t.expense === 130000 && t.profit === 370000, t);
  ok("shakhsi and safi bachat are counted apart", t.shakhsi === 60000 && t.safi === 200000, t);
  ok("a row's kind comes from its category", kindOf("Shakhsi", 0, 5) === "shakhsi" && kindOf("SafiBachat", 0, 0) === "safi" && kindOf("Freight", 9, 0) === "income" && kindOf("Freight", 0, 9) === "expense" && kindOf("Capital", 9, 0) === "capital");
}

console.log("lease: the truck ledger and what is still to pay");
{
  // the khata starts at minus what was to pay; trips (net of home money) and payments climb back to it
  const toPay = 800000;
  const rows = [
    { category: "Freight", received: 300000, paid: 0 },
    { category: "Diesel", received: 0, paid: 100000 },
    { category: "Shakhsi", received: 0, paid: 20000 },
    { category: "Qist", received: 150000, paid: 0 },
  ];
  const khataBalance = -toPay + rows.reduce((s, r) => s + r.received - r.paid, 0);
  const net = 300000 - 100000 - 20000; // the trip's qist after money taken for home
  const stillToPay = toPay - net - 150000;
  ok("minus of the khata = still to pay", -khataBalance === stillToPay && stillToPay === 470000, { khataBalance, stillToPay });
  const t = bucketTotals(rows);
  ok("a qist received is not the truck's income", t.income === 300000 && t.qist === 150000 && t.profit === 200000, t);
  ok("Qist is its own kind", kindOf("Qist", 5, 0) === "qist");
}

// ---- fuel: the diesel price of the day, litres read from a description, and when to believe them
{
  console.log("fuel rate and litres");
  const prices = [{ date: "2020-01-01", rate: 346 }, { date: "2026-12-16", rate: 330 }, { date: "2027-01-01", rate: 318 }];
  ok("price on a day = the latest one that started on or before it", rateAt(prices, "2026-12-15") === 346 && rateAt(prices, "2026-12-16") === 330 && rateAt(prices, "2027-02-01") === 318);
  ok("before the first price, the first price", rateAt([{ date: "2026-05-01", rate: 300 }], "2025-01-01") === 300);
  ok("no prices at all: the fallback, never a petrol-era number", rateAt([], "2026-01-01") === FALLBACK_DIESEL && FALLBACK_DIESEL === 346);
  ok("a timestamp works like a date", priceAt(prices, "2026-12-16T09:30:00Z")?.rate === 330 && priceAt(prices, new Date("2026-12-20T00:00:00Z").getTime())?.rate === 330);

  ok("reads 1000 litres", litresFromText("Dawood Online TLH 569 Gadi Diesel 1000 litres") === 1000);
  ok("reads 150 L and 150L", litresFromText("Diesel 150 L") === 150 && litresFromText("Diesel 150L Hub") === 150);
  ok("reads 1,200 ltrs (comma)", litresFromText("1,200 ltrs diesel") === 1200);
  ok("reads Urdu litres", litresFromText("ڈیزل 300 لیٹر") === 300);
  ok("a plate or an amount is not litres", litresFromText("TLH 569 Gadi Diesel") === null && litresFromText("Diesel 54400") === null && litresFromText("Lahore 500") === null);
  ok("too small / too big is not litres", litresFromText("5 L") === null && litresFromText("9000 L") === null);

  ok("litres that fit the money are believed", trustedLitres(300, 81600, 346) === 300 && trustedLitres(1000, 346000, 346) === 1000);
  ok("litres that do not fit the money are not (oil, part payment)", trustedLitres(40, 200000, 346) === null && trustedLitres(1000, 100000, 346) === null);
  ok("nothing to believe without litres or money", trustedLitres(null, 5000, 346) === null && trustedLitres(100, 0, 346) === null);

  // the system reads the price itself
  const page1 = "<html><body><script>var x=1</script><h1>Petroleum Prices</h1><p>Prices w.e.f 28-November-2026</p><table><tr><td>Petrol (Super)</td><td>PKR 313.0</td><td>PKR 312.0</td></tr><tr><td>High Speed Diesel</td><td>PKR 346.0</td><td>PKR 351.5</td></tr></table></body></html>";
  const r1 = parseDieselPage(page1);
  ok("reads the NEW diesel price and its start date from the price table", r1?.rate === 351.5 && r1?.date === "2026-11-28");
  const r2 = parseDieselPage("<p>Latest Petrol Price in Pakistan is Rs. 312/Ltr, High Speed Diesel is Rs. 346/Ltr</p>");
  ok("reads the one-line form too (no date)", r2?.rate === 346 && r2?.date === null);
  ok("never takes the petrol price", parseDieselPage("<p>Petrol (Super) PKR 313.0 PKR 312.0</p>") === null);
  ok("a nonsense number is refused", parseDieselPage("<p>High Speed Diesel is Rs. 3/Ltr</p>") === null && parseDieselPage("no prices here") === null);
}

// ---- workshop: what the work was and who did it, read from the ledger line
{
  console.log("workshop work type");
  const d = "Dawood Online TLD 918 Gadi engine Marmat Kharcha Baghwan TO Shah Fahad Autos";
  const sp = splitDescription(d);
  ok("the garage is the name after TO", sp.vendor === "Shah Fahad Autos");
  ok("the words before TO say the work", /engine Marmat/.test(sp.narrative) && !/Shah Fahad/.test(sp.narrative));
  ok("engine marmat under Garage is engine work", workOf("Garage", sp.narrative) === "engine");
  ok("a garage name with 'Tyre' in it does not make it tyre work", workOf("Other", splitDescription("Baghwan Gadi Marmat TO Umar Shah Tyre Commission Agent").narrative) === "general");
  ok("the kind chosen in the ledger wins for tyres / battery / oil", workOf("Tyre", "gadi kharcha") === "tyres" && workOf("Battery", "x") === "battery" && workOf("MobilOil", "engine mobil") === "oil");
  ok("gearbox, brakes, springs are told apart", workOf("Garage", "gearbox marmat") === "transmission" && workOf("Garage", "brake lining") === "brakes" && workOf("Garage", "patta spring") === "suspension");
  ok("nothing said: general repair / parts", workOf("Garage", "gadi kharcha") === "general" && workOf("PartsBill", "bill hisab") === "parts");
  ok("no TO: no garage", splitDescription("gadi marmat").vendor === null);
}

console.log(failures === 0 ? "\nALL PASSED" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
