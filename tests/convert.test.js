// Money and measurement detection/conversion (pure logic):  node tests/convert.test.js
const fs = require("fs");
const path = require("path");
const src = fs.readFileSync(path.join(__dirname, "..", "hot-tip.uc.js"), "utf8");
const a = src.indexOf("// <logic>"), b = src.indexOf("// </logic>");
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const L = new Function("clamp", src.slice(a, b) + `
return { parseNumber, findMoney, convertMoney, formatMoney, findMeasurement, convertMeasurement, formatNumber,
  pickConversion, moneyResult, resolveTargetCurrency, resolveSystem, regionOf };`)(clamp);

let failed = 0;
const ok = (l, c) => { console.log((c ? "PASS" : "FAIL") + "  " + l); if (!c) failed++; };
const near = (x, y, e = 1e-6) => Math.abs(x - y) <= e * Math.max(1, Math.abs(y));

// ---- numbers
ok("1,234.56", L.parseNumber("1,234.56") === 1234.56);
ok("1.234,56", L.parseNumber("1.234,56") === 1234.56);
ok("1,5 is a decimal comma", L.parseNumber("1,5") === 1.5);
ok("1,234 is thousands", L.parseNumber("1,234") === 1234);
ok("1.234.567 is thousands", L.parseNumber("1.234.567") === 1234567);
ok("nbsp thousands", L.parseNumber("1 234,5") === 1234.5);
ok("junk is NaN", Number.isNaN(L.parseNumber("abc")));

// ---- money detection
const m = (t) => L.findMoney(t);
ok("$25", m("$25").code === "USD" && m("$25").amount === 25);
ok("$1,299.99", m("$1,299.99").amount === 1299.99);
ok("€30,50 (decimal comma)", m("€30,50").code === "EUR" && m("€30,50").amount === 30.5);
ok("25 EUR", m("25 EUR").code === "EUR" && m("25 EUR").amount === 25);
ok("EUR 25", m("EUR 25").amount === 25);
ok("25€ and 25 €", m("25€").code === "EUR" && m("25 €").code === "EUR");
ok("£1,200.50", m("£1,200.50").code === "GBP" && m("£1,200.50").amount === 1200.5);
ok("¥5000", m("¥5000").code === "JPY");
ok("C$40 is CAD, A$40 is AUD, US$40 is USD", m("C$40").code === "CAD" && m("A$40").code === "AUD" && m("US$40").code === "USD");
ok("$5m is five million dollars", m("$5m").amount === 5e6);
ok("$2.5k", m("$2.5k").amount === 2500);
ok("$3 million", m("$3 million").amount === 3e6);
ok("100 euros", m("100 euros").code === "EUR" && m("100 euros").amount === 100);
ok("20 dollars", m("20 dollars").code === "USD");
ok("first amount wins in prose", m("I paid $25 and then €40").code === "USD");
ok("amount in the middle of a sentence", m("The ticket costs 49,90 € per person").amount === 49.9);
ok("plain numbers are not money", m("There were 25 people") === null && m("in 2024 we") === null);
ok("a lone currency sign is not money", m("costs $ a lot") === null);
ok("words like 'try' are not codes", m("try 5 times") === null);

// ---- money conversion
const rates = { USD: 1, EUR: 0.9, GBP: 0.8, JPY: 150 };
ok("USD to EUR", near(L.convertMoney(100, "USD", "EUR", rates), 90));
ok("EUR to GBP via USD", near(L.convertMoney(90, "EUR", "GBP", rates), 80));
ok("unknown currency gives null", L.convertMoney(1, "USD", "XXX", rates) === null);
ok("formatMoney EUR", L.formatMoney(23.1, "EUR", "en-US") === "€23.10");
ok("formatMoney JPY has no decimals", L.formatMoney(1234.4, "JPY", "en-US").replace(/[^\d]/g, "") === "1234");

// ---- measurement detection
const f = (t) => L.findMeasurement(t);
ok("5 km", f("5 km").unit === "km" && f("5 km").value === 5);
ok("5km (no space)", f("5km").unit === "km");
ok("3.5 miles", f("3.5 miles").unit === "mi" && f("3.5 miles").value === 3.5);
ok("1,5 kg (decimal comma)", f("1,5 kg").value === 1.5);
ok("1,000 km", f("1,000 km").value === 1000);
ok("72°F", f("72°F").unit === "f" && f("72°F").value === 72);
ok("-5 °C", f("-5 °C").unit === "c" && f("-5 °C").value === -5);
ok("20 degrees Celsius", f("20 degrees Celsius").unit === "c");
ok("6'2\"", f("6'2\"").unit === "in" && f("6'2\"").value === 74);
ok("5 ft 10 in", f("5 ft 10 in").value === 70);
ok("12 lbs and 12 lb and 12 pounds", f("12 lbs").unit === "lb" && f("12 lb").unit === "lb" && f("12 pounds").unit === "lb");
ok("2 L and 2 litres", f("2 L").unit === "l" && f("2 litres").unit === "l");
ok("250 mL", f("250 mL").unit === "ml");
ok("8 fl oz", f("8 fl oz").unit === "floz");
ok("60 mph and 100 km/h", f("60 mph").unit === "mph" && f("100 km/h").unit === "kmh");
ok("10 m/s is not 10 m", f("10 m/s").unit === "ms");
ok("5G is not grams", f("a 5G network") === null);
ok("5 min is not meters or miles", f("wait 5 min") === null);
ok("a bare quoted number is not inches", f('he said "100" twice') === null);
ok("plain numbers are not measurements", f("There were 25 people") === null);
ok("a year is not a measurement", f("in 2024 I") === null);
ok("units inside words are ignored", f("the 5 mm") !== null && f("room5m") === null);

// ---- measurement conversion
const c = (t, sys) => { const x = f(t); return x && L.convertMeasurement(x, sys, "en-US"); };
ok("5 km to imperial = 3.11 mi", c("5 km", "imperial").text === "3.11 mi");
ok("100 km to imperial = 62.1 mi", c("100 km", "imperial").text === "62.1 mi");
ok("800 m to imperial is in feet", /ft$/.test(c("800 m", "imperial").text));
ok("30 cm to imperial is in inches", c("30 cm", "imperial").text === "11.8 in");
ok("1 kg to imperial = 2.2 lb", c("1 kg", "imperial").text === "2.2 lb");
ok("200 g to imperial = 7.05 oz", c("200 g", "imperial").text === "7.05 oz");
ok("250 mL to imperial = 8.45 fl oz", c("250 mL", "imperial").text === "8.45 fl oz");
ok("4 L to imperial = 1.06 gal", c("4 L", "imperial").text === "1.06 gal");
ok("100 km/h to imperial = 62.1 mph", c("100 km/h", "imperial").text === "62.1 mph");
ok("20°C to imperial = 68°F", c("20°C", "imperial").text === "68°F");
ok("1 mi to metric = 1.61 km", c("1 mile", "metric").text === "1.61 km");
ok("6 ft to metric = 1.83 m", c("6 ft", "metric").text === "1.83 m");
ok("6'2\" to metric = 1.88 m", c("6'2\"", "metric").text === "1.88 m");
ok("5 in to metric = 12.7 cm", c("5 inches", "metric").text === "12.7 cm");
ok("1 lb to metric is in grams", c("1 lb", "metric").text === "454 g");
ok("5 lb to metric = 2.27 kg", c("5 lb", "metric").text === "2.27 kg");
ok("8 fl oz to metric = 237 mL", c("8 fl oz", "metric").text === "237 mL");
ok("1 gal to metric = 3.79 L", c("1 gallon", "metric").text === "3.79 L");
ok("60 mph to metric = 96.6 km/h", c("60 mph", "metric").text === "96.6 km/h");
ok("72°F to metric = 22.2°C", c("72°F", "metric").text === "22.2°C");
ok("already in the target system gives nothing", c("5 km", "metric") === null && c("5 miles", "imperial") === null && c("20°C", "metric") === null);

// ---- picking
const base = { money: true, units: true, currency: "EUR", system: "imperial", locale: "en-US" };
let p = L.pickConversion("It costs $25", base);
ok("money gives a pending conversion", p && p.type === "money" && p.from === "USD" && p.to === "EUR" && p.amount === 25);
ok("same currency as the target gives nothing", L.pickConversion("It costs €25", base) === null);
p = L.pickConversion("a 5 km run", base);
ok("measurement gives a ready chip with a copy value", p && p.type === "unit" && p.text === "≈ 3.11 mi" && p.copy === "3.11 mi");
ok("money switched off ignores money", L.pickConversion("$25", Object.assign({}, base, { money: false })) === null);
ok("units switched off ignores units", L.pickConversion("5 km", Object.assign({}, base, { units: false })) === null);
ok("nothing to convert gives nothing", L.pickConversion("hello world", base) === null);
ok("the earlier of money and measurement wins", L.pickConversion("5 km for $25", base).type === "unit" && L.pickConversion("$25 for 5 km", base).type === "money");
ok("$5m is money, not meters", L.pickConversion("$5m", base).type === "money");
p = L.moneyResult({ amount: 100, from: "USD", to: "EUR" }, rates, "en-US");
ok("moneyResult formats with the target currency", p && p.text === "≈ €90.00" && p.copy === "€90.00");
ok("moneyResult with missing rates is null", L.moneyResult({ amount: 1, from: "USD", to: "XXX" }, rates, "en-US") === null);

// ---- settings resolution
ok("Auto currency from region", L.resolveTargetCurrency("Auto", "GB") === "GBP" && L.resolveTargetCurrency("", "DE") === "EUR" && L.resolveTargetCurrency("auto", "ZZ") === "USD");
ok("a typed code wins, any case", L.resolveTargetCurrency("jpy", "US") === "JPY");
ok("junk setting falls back to the region", L.resolveTargetCurrency("dollars", "CA") === "CAD");
ok("Auto system from region", L.resolveSystem(0, "US") === "imperial" && L.resolveSystem(0, "DE") === "metric" && L.resolveSystem(0, "GB") === "metric");
ok("explicit system wins", L.resolveSystem(1, "US") === "metric" && L.resolveSystem(2, "DE") === "imperial");
ok("region from a language tag", L.regionOf("en-US") === "US" && L.regionOf("de-DE") === "DE" && L.regionOf("de") === "DE");

process.exit(failed ? 1 : 0);
