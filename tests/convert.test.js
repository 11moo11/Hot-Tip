// Money and measurement detection/conversion (pure logic):  node tests/convert.test.js
const fs = require("fs");
const path = require("path");
const src = fs.readFileSync(path.join(__dirname, "..", "hot-tip.uc.js"), "utf8");
const a = src.indexOf("// <logic>"), b = src.indexOf("// </logic>");
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const L = new Function("clamp", src.slice(a, b) + `
return { isNumberList, parseNumber, findMoney, findAllMoney, findNumbers, sumValues, formatPlain, pickConversions, convertMoney, formatMoney, findMeasurement, convertMeasurement, formatNumber,
  moneyResult, resolveTargetCurrency, resolveSystem, regionOf };`)(clamp);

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
ok("1h 56m is a duration", f("1h 56m") === null && f("2 hrs 5m") === null && f("2m 30s") === null);
ok("5m and 5 m still metres", f("5m").unit === "m" && f("a 5 m wall").unit === "m");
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

// ---- several amounts
const all = (t) => L.findAllMoney(t).map((x) => x.code + x.amount).join(",");
ok("a column of amounts, one per line (the checkout example)", all("Subtotal:\n\u00a319.90\nShipping:\n\u00a314.00\nCoupon Code:\nAdd Coupon\nGrand total:\n\u00a333.90") === "GBP19.9,GBP14,GBP33.9");
ok("amounts on one line", all("\u00a319.90 \u00a314.00 \u00a333.90") === "GBP19.9,GBP14,GBP33.9");
ok("a number with both a leading and a trailing currency counts once", all("\u00a314.00 GBP") === "GBP14");
ok("a currency sign on the next line is not taken as this number's currency", all("19.90\n\u00a314.00") === "GBP14");
ok("mixed currencies are kept apart", all("$10 and \u20ac20") === "USD10,EUR20");
ok("a trailing-currency list", all("10 EUR, 20 EUR, 5 EUR") === "EUR10,EUR20,EUR5");

// ---- plain numbers
const nums = (t) => L.findNumbers(t).map((x) => x.value).join(",");
ok("numbers one per line", nums("12\n30\n8.5") === "12,30,8.5");
ok("thousands separators", nums("1,200 and 3,400.50") === "1200,3400.5");
ok("negative numbers", nums("100 -25") === "100,-25");
ok("numbers glued to words are not numbers", nums("A4 mp3 5th x2") === "");
ok("times are not numbers", nums("at 12:30 sharp") === "");
ok("dates are not numbers", nums("on 2024-12-12 and 12/12/2024") === "");
ok("a sentence-ending full stop is fine", nums("it was 5. then 7.") === "5,7");
const sv = L.sumValues([19.9, 14, 33.9], [1, 0, 1]);
ok("no floating point dust: 19.9 + 14 + 33.9 = 67.8", sv.total === 67.8 && sv.decimals === 1);
ok("integers stay integers", L.sumValues([1, 2, 3], [0, 0, 0]).total === 6);
ok("formatPlain trims trailing zeros and groups digits", L.formatPlain(1234.5, 1, "en-US") === "1,234.5" && L.formatPlain(6, 0, "en-US") === "6");

// ---- picking
const base = { money: true, units: true, sums: true, currency: "EUR", system: "imperial", locale: "en-US" };
const pick = (t, o) => L.pickConversions(t, Object.assign({}, base, o));
let p = pick("It costs $25");
ok("one amount gives a pending conversion", p.length === 1 && p[0].type === "money" && p[0].items[0].code === "USD" && p[0].items[0].amount === 25 && p[0].to === "EUR" && p[0].prefix === "\u2248");
ok("same currency as the target gives nothing", pick("It costs \u20ac25").length === 0);
p = pick("a 5 km run");
ok("a measurement gives a ready chip with a copy value", p.length === 1 && p[0].type === "static" && p[0].text === "\u2248 3.11 mi" && p[0].copy === "3.11 mi");
ok("money switched off ignores money", pick("$25", { money: false }).length === 0);
ok("units switched off ignores units", pick("5 km", { units: false }).length === 0);
ok("nothing to convert gives nothing", pick("hello world").length === 0);
ok("the earlier of money and measurement wins", pick("5 km for $25")[0].type === "static" && pick("$25 for 5 km")[0].type === "money");
ok("$5m is money, not meters", pick("$5m")[0].type === "money");

// sums of money
const totals = "Subtotal:\n\u00a319.90\nShipping:\n\u00a314.00\nGrand total:\n\u00a333.90";
p = pick(totals);
ok("several amounts in another currency: a total plus its conversion", p.length === 2 && p[0].type === "static" && p[0].text === "\u03a3 \u00a367.80" && p[0].copy === "\u00a367.80");
ok("the conversion is of the total", p[1].type === "money" && p[1].items.length === 1 && p[1].items[0].code === "GBP" && p[1].items[0].amount === 67.8 && p[1].to === "EUR" && p[1].prefix === "\u2248");
p = pick(totals, { currency: "GBP" });
ok("several amounts already in your currency: just the total", p.length === 1 && p[0].text === "\u03a3 \u00a367.80");
p = pick("$10 and \u20ac20 and \u00a35", { currency: "EUR" });
ok("different currencies are never added together: each is converted on its own", p.length === 2 && p.every((c) => c.type === "money" && c.items.length === 1 && c.prefix === "\u2248") && p[0].items[0].code === "USD" && p[1].items[0].code === "GBP");
ok("the amount already in your currency gets no chip", !p.some((c) => c.items[0].code === "EUR"));
p = pick("$10 and $5 and \u00a32 and \u00a33", { currency: "EUR" });
ok("each currency with several amounts gets its own total, then its own conversion", p.length === 4 && p[0].text === "\u03a3 $15.00" && p[1].items[0].code === "USD" && p[1].items[0].amount === 15 && p[2].text === "\u03a3 \u00a35.00" && p[3].items[0].code === "GBP" && p[3].items[0].amount === 5);
p = pick("\u03a3 \u00a367.80: the total\n\u2248 $84.75: that total converted", { currency: "USD" });
ok("the same price shown in two currencies is not double counted (one conversion of the GBP price, nothing for the USD one)", p.length === 1 && p[0].type === "money" && p[0].items[0].code === "GBP" && p[0].items[0].amount === 67.8 && p[0].to === "USD");
ok("at most three currencies are shown", pick("$1 \u20ac2 \u00a33 \u00a54 C$5", { currency: "CHF" }).length === 3);
ok("money switched off also switches off money totals", pick(totals, { money: false }).length === 0 || pick(totals, { money: false })[0].text.indexOf("\u00a3") === -1);

// sums of plain numbers
p = pick("12\n30\n8.5");
ok("several plain numbers are added up", p.length === 1 && p[0].type === "static" && p[0].text === "\u03a3 50.5" && p[0].copy === "50.5");
ok("one plain number is left alone", pick("42").length === 0);
ok("a rating with its review count is not summed (4.9 (9))", pick("4.9 (9)").length === 0);
ok("a rating out of five is not summed", pick("4.9 out of 5").length === 0);
ok("page numbers are not summed", pick("page 3 of 12").length === 0);
ok("a subtraction is not summed", pick("100 - 25").length === 0);
ok("numbers inside a sentence are not summed", pick("I bought 3 apples and 4 pears").length === 0);
ok("a comma separated run is summed", pick("12, 30, 8.5")[0].text === "\u03a3 50.5");
ok("numbers joined by plus signs are summed", pick("12 + 30 + 8")[0].text === "\u03a3 50");
ok("numbers on one line separated by spaces are summed", pick("12 30 8.5")[0].text === "\u03a3 50.5");
ok("isNumberList accepts lists and rejects everything else", L.isNumberList("1\n2\n3") && L.isNumberList("1, 2; 3") && !L.isNumberList("1 (2)") && !L.isNumberList("1 and 2") && !L.isNumberList("A4 5"));
ok("summing can be switched off", pick("12\n30\n8.5", { sums: false }).length === 0);
ok("numbers with a unit use the measurement path, not a sum", pick("5 km and 3 km", { system: "imperial" })[0].text === "\u2248 3.11 mi");
ok("money beats a plain-number sum", pick("1 2 3 and $4")[0].type === "money");
ok("prose with one number gives nothing", pick("I have 3 apples").length === 0);
ok("large sums are grouped", pick("1,200\n3,400.50")[0].text === "\u03a3 4,600.5");

// finishing a money chip
const R = (det) => L.moneyResult(det, rates, "en-US");
p = R({ items: [{ amount: 100, code: "USD" }], to: "EUR", prefix: "\u2248" });
ok("moneyResult formats with the target currency", p && p.text === "\u2248 \u20ac90.00" && p.copy === "\u20ac90.00");
p = R({ items: [{ amount: 100, code: "USD" }, { amount: 90, code: "EUR" }, { amount: 80, code: "GBP" }], to: "EUR", prefix: "\u03a3 \u2248" });
ok("several amounts are each converted, then added (90 + 90 + 90)", p && p.text === "\u03a3 \u2248 \u20ac270.00" && p.copy === "\u20ac270.00");
ok("moneyResult with a missing rate is null", R({ items: [{ amount: 1, code: "USD" }, { amount: 1, code: "XXX" }], to: "EUR", prefix: "\u2248" }) === null);

// ---- settings resolution
ok("Auto currency from region", L.resolveTargetCurrency("Auto", "GB") === "GBP" && L.resolveTargetCurrency("", "DE") === "EUR" && L.resolveTargetCurrency("auto", "ZZ") === "USD");
ok("a typed code wins, any case", L.resolveTargetCurrency("jpy", "US") === "JPY");
ok("junk setting falls back to the region", L.resolveTargetCurrency("dollars", "CA") === "CAD");
ok("Auto system from region", L.resolveSystem(0, "US") === "imperial" && L.resolveSystem(0, "DE") === "metric" && L.resolveSystem(0, "GB") === "metric");
ok("explicit system wins", L.resolveSystem(1, "US") === "metric" && L.resolveSystem(2, "DE") === "imperial");
ok("region from a language tag", L.regionOf("en-US") === "US" && L.regionOf("de-DE") === "DE" && L.regionOf("de") === "DE");

process.exit(failed ? 1 : 0);
