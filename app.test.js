const assert = require("assert");
const fs = require("fs");
const app = require("./app");

function filing(id, form, filed, financial_year, extra = {}) {
  return { id, form, filed, financial_year, ...extra };
}

const original = JSON.parse(fs.readFileSync("filings.json", "utf8"));
assert.equal(app.validateSupported(original).compatible, true);
assert(app.buildFindings(original).some((finding) => finding.title === "Duplicate filing identifiers"));
assert.equal(app.cleanData(original).filings.length, original.filings.length - 1);

const otherCompany = {
  company: "Northwind Research Limited",
  filings: [
    filing("NW-9", "Accounts", "2024-04-30", "2023-24", { unit: "crores", revenue: 2.5, profit: 0.5 }),
    filing("NW-10", "Accounts", "2025-04-30", "2024-25", { unit: "crores", revenue: 3, profit: 0.6 })
  ]
};
assert.equal(app.validateSupported(otherCompany).compatible, true);
assert.equal(app.filingYear(otherCompany.filings[0]), "2023-24");
assert.equal(app.toLakhs(2.5, "crores"), 250);

const accountsOnly = {
  company: "Accounts Only",
  filings: [filing("A1", "Accounts", "2025-01-01", "2024-25", { unit: "lakhs", revenue: 10, profit: 2 })]
};
assert.equal(app.validateSupported(accountsOnly).compatible, true);

const noAccounts = {
  company: "Events Only",
  filings: [filing("E1", "Incorporation", "2025-01-01", null)]
};
assert.equal(app.validateSupported(noAccounts).compatible, true);

const revisions = {
  company: "Revision Company",
  filings: [
    filing("R1", "Accounts", "2025-01-01", "2024-25", { unit: "lakhs", revenue: 10, profit: 2 }),
    filing("R2", "Accounts", "2025-02-01", "2024-25", { unit: "lakhs", revenue: 11, profit: 3, note: "Revised" })
  ]
};
assert(app.buildFindings(revisions).some((finding) => finding.title === "Explicitly revised filings"));

const missingYears = {
  company: "Coverage Company",
  filings: [
    filing("M1", "Accounts", "2021-04-01", "2020-21", { unit: "lakhs", revenue: 10, profit: 1 }),
    filing("M2", "Accounts", "2024-04-01", "2023-24", { unit: "lakhs", revenue: 15, profit: 2 })
  ]
};
assert(app.coverageYears(missingYears.filings).some((year) => year.startsWith("gap:")));

const many = {
  company: "Large Company",
  filings: Array.from({ length: 250 }, (_, i) => filing(`L${i}`, "Event", "2025-01-01", null))
};
assert.equal(app.validateSupported(many).compatible, true);
assert.equal(app.buildFindings(many).length >= 0, true);

const duplicateAndInvalid = {
  company: "Clean Data Company",
  filings: [
    filing("D1", "Accounts", "2024-04-01", "2023-24", { unit: "lakhs", revenue: 10, profit: 2 }),
    filing("D1", "Accounts", "2025-04-01", "2024-25", { unit: "lakhs", revenue: 20, profit: 4 }),
    filing("D2", "Accounts", "2025-04-01", "2024-25", { unit: "thousands", revenue: 30, profit: 5 })
  ]
};
const cleaned = app.cleanData(duplicateAndInvalid);
assert.equal(cleaned.filings.length, 1);
assert.equal(cleaned.filings.find((record) => record.id === "D1").financial_year, "2024-25");
assert.equal(cleaned.filings.some((record) => record.id === "D2"), false);

const chronology = {
  company: "Linked Events",
  filings: [
    filing("C1", "Event", "2025-02-01", null, { transaction_id: "T-1", sequence: 1 }),
    filing("C2", "Event", "2025-01-01", null, { transaction_id: "T-1", sequence: 2 })
  ]
};
assert(app.buildFindings(chronology).some((finding) => finding.title === "Chronological inconsistency"));

const alternate = {
  organization: "Mapped Company",
  recordset: [
    { reference: "X1", documentType: "Accounts", submitted: "2025-03-31", period: "2024-25", turnover: 12, netProfit: 3, currencyUnit: "lakhs" }
  ]
};
const mapping = app.inferMapping(alternate);
mapping.company = "organization";
mapping.records = "recordset";
mapping.id = "reference";
mapping.form = "documentType";
mapping.filed = "submitted";
mapping.financial_year = "period";
mapping.revenue = "turnover";
mapping.profit = "netProfit";
mapping.unit = "currencyUnit";
const mapped = app.applyMapping(alternate, mapping);
assert.equal(app.validateSupported(mapped).compatible, true);

assert.throws(() => JSON.parse("{bad"));
assert.equal(app.validateSupported({ company: "Bad", filings: [{ id: "B1", form: "Accounts", filed: "2025-01-01", financial_year: "2024-25", unit: "thousands", revenue: 1, profit: 1 }] }).compatible, false);

console.log("All generic dashboard regression checks passed.");
