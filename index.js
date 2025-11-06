require("dotenv").config();
const express = require("express");
const cors = require("cors");
const mysql = require("mysql2/promise");

const app = express();
app.use(cors());
app.use(express.json());

// ---------- DB POOL ----------
const pool = mysql.createPool({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASS,
  database: process.env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
});

// ---------- UTIL: pagination / sorting / date filter ----------
function getPagination(req) {
  const page = Math.max(parseInt(req.query.page || "1", 10), 1);
  const limit = Math.min(Math.max(parseInt(req.query.limit || "50", 10), 1), 500);
  const offset = (page - 1) * limit;
  return { page, limit, offset };
}

function getSorting(req, allowedCols, defaultCol = "latest_date", defaultDir = "DESC") {
  const sort_by = (req.query.sort_by || defaultCol).toString();
  const sort_dir = (req.query.sort_dir || defaultDir).toString().toUpperCase();
  const dir = sort_dir === "ASC" ? "ASC" : "DESC";
  const col = allowedCols.includes(sort_by) ? sort_by : defaultCol;
  return { sort_by: col, sort_dir: dir };
}

function addDateRange(where, params, req) {
  const from = req.query.date_from;
  const to = req.query.date_to;
  if (from) {
    where.push("latest_date >= ?");
    params.push(from);
  }
  if (to) {
    where.push("latest_date <= ?");
    params.push(to);
  }
}

// Build WHERE for simple equality filters (only allowed columns)
function buildWhere(req, allowedFilterCols) {
  const where = [];
  const params = [];

  allowedFilterCols.forEach((col) => {
    const v = req.query[col];
    if (v !== undefined && v !== "") {
      where.push(`${col} = ?`);
      params.push(v);
    }
  });

  addDateRange(where, params, req);
  return { where, params };
}

// Generic handler for a VIEW with filters/pagination/sorting
async function queryView(res, viewName, req, {
  allowedFilterCols = [],
  allowedSortCols = [],
}) {
  try {
    const { where, params } = buildWhere(req, allowedFilterCols);
    const { page, limit, offset } = getPagination(req);
    const { sort_by, sort_dir } = getSorting(req, allowedSortCols);

    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const orderSql = `ORDER BY ${sort_by} ${sort_dir}`;
    const limitSql = `LIMIT ? OFFSET ?`;

    // Count
    const countSql = `SELECT COUNT(*) AS cnt FROM ${viewName} ${whereSql}`;
    const [countRows] = await pool.query(countSql, params);
    const total = countRows[0]?.cnt || 0;

    // Data
    const dataSql = `SELECT * FROM ${viewName} ${whereSql} ${orderSql} ${limitSql}`;
    const [rows] = await pool.query(dataSql, [...params, limit, offset]);

    return res.json({
      status: "success",
      page,
      limit,
      total,
      rows,
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ status: "error", message: err.message });
  }
}

// ---------------- Health ----------------
app.get("/health", async (_req, res) => {
  try {
    const [r] = await pool.query("SELECT 1 AS ok");
    res.json({ ok: r[0].ok === 1 });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ---------------- ENDPOINTS ----------------
// 1) Portfolio Level (by portfolio_id)
app.get("/api/portfolio", async (req, res) => {
  // filters: portfolio_id; date_from/date_to
  await queryView(res, "portfolio_level_summary", req, {
    allowedFilterCols: ["portfolio_id"],
    allowedSortCols: [
      "portfolio_id", "latest_date",
      "today_total","yesterday_total",
      "daily_return_pct","d3_return_pct","w1_return_pct",
      "mtd_return_pct","m1_return_pct","m3_return_pct",
      "m6_return_pct","fytd_return_pct"
    ],
  });
});

// convenience detail route
app.get("/api/portfolio/:portfolio_id", async (req, res) => {
  req.query.portfolio_id = req.params.portfolio_id;
  await queryView(res, "portfolio_level_summary", req, {
    allowedFilterCols: ["portfolio_id"],
    allowedSortCols: ["latest_date"],
  });
});

// PAN Level Summary
app.get("/api/pan", async (req, res) => {
  await queryView(res, "pan_kpi_summary", req, {
    allowedFilterCols: ["pan_id"],
    allowedSortCols: [
      "pan_id","latest_date","today_total","yesterday_total",
      "daily_return_pct","d3_return_pct","w1_return_pct",
      "mtd_return_pct","m1_return_pct","m3_return_pct",
      "m6_return_pct","fytd_return_pct"
    ]
  });
});

// PAN detail by ID
app.get("/api/pan/:pan_id", async (req, res) => {
  req.query.pan_id = req.params.pan_id;
  await queryView(res, "pan_kpi_summary", req, {
    allowedFilterCols: ["pan_id"],
    allowedSortCols: ["latest_date"]
  });
});


// Account Level Summary
app.get("/api/account", async (req, res) => {
  await queryView(res, "account_kpi_summary", req, {
    allowedFilterCols: ["account_id", "pan_id"],
    allowedSortCols: [
      "account_id","pan_id","latest_date",
      "today_total","yesterday_total",
      "daily_return_pct","d3_return_pct","w1_return_pct",
      "mtd_return_pct","m1_return_pct","m3_return_pct",
      "m6_return_pct","fytd_return_pct"
    ]
  });
});

// Account detail by ID
app.get("/api/account/:account_id", async (req, res) => {
  req.query.account_id = req.params.account_id;
  await queryView(res, "account_kpi_summary", req, {
    allowedFilterCols: ["account_id"],
    allowedSortCols: ["latest_date"]
  });
});


// 2) Portfolio + AssetClass1
app.get("/api/portfolio-class1", async (req, res) => {
  // filters: portfolio_id, asset_class_1; date_from/date_to
  await queryView(res, "portfolio_assetclass1_summary", req, {
    allowedFilterCols: ["portfolio_id", "asset_class_1"],
    allowedSortCols: [
      "portfolio_id","asset_class_1","latest_date",
      "today_total","yesterday_total",
      "daily_return_pct","d3_return_pct","w1_return_pct",
      "mtd_return_pct","m1_return_pct","m3_return_pct",
      "m6_return_pct","fytd_return_pct"
    ],
  });
});

// 3) Portfolio + AssetClass2
app.get("/api/portfolio-class2", async (req, res) => {
  // filters: portfolio_id, asset_class_1, asset_class_2; date_from/date_to
  await queryView(res, "portfolio_assetclass2_summary", req, {
    allowedFilterCols: ["portfolio_id", "asset_class_1", "asset_class_2"],
    allowedSortCols: [
      "portfolio_id","asset_class_1","asset_class_2","latest_date",
      "today_total","yesterday_total",
      "daily_return_pct","d3_return_pct","w1_return_pct",
      "mtd_return_pct","m1_return_pct","m3_return_pct",
      "m6_return_pct","fytd_return_pct"
    ],
  });
});

// 4) AssetClass1 Across All Portfolios
app.get("/api/class1", async (req, res) => {
  // filters: asset_class_1; date_from/date_to
  await queryView(res, "assetclass1_allportfolios_summary", req, {
    allowedFilterCols: ["asset_class_1"],
    allowedSortCols: [
      "asset_class_1","latest_date",
      "today_total","yesterday_total",
      "daily_return_pct","d3_return_pct","w1_return_pct",
      "mtd_return_pct","m1_return_pct","m3_return_pct",
      "m6_return_pct","fytd_return_pct"
    ],
  });
});

// 5) AssetClass2 Across All Portfolios
app.get("/api/class2", async (req, res) => {
  // filters: asset_class_1, asset_class_2; date_from/date_to
  await queryView(res, "assetclass2_allportfolios_summary", req, {
    allowedFilterCols: ["asset_class_1", "asset_class_2"],
    allowedSortCols: [
      "asset_class_1","asset_class_2","latest_date",
      "today_total","yesterday_total",
      "daily_return_pct","d3_return_pct","w1_return_pct",
      "mtd_return_pct","m1_return_pct","m3_return_pct",
      "m6_return_pct","fytd_return_pct"
    ],
  });
});

// 6) Category Level
app.get("/api/category", async (req, res) => {
  // filters: category; date_from/date_to
  await queryView(res, "category_level_summary", req, {
    allowedFilterCols: ["category"],
    allowedSortCols: [
      "category","latest_date",
      "today_total","yesterday_total",
      "daily_return_pct","d3_return_pct","w1_return_pct",
      "mtd_return_pct","m1_return_pct","m3_return_pct",
      "m6_return_pct","fytd_return_pct"
    ],
  });
});

// 7) Fund Security Level
app.get("/api/security", async (req, res) => {
  // filters: fund_security; date_from/date_to
  await queryView(res, "fund_security_level_summary", req, {
    allowedFilterCols: ["fund_security"],
    allowedSortCols: [
      "fund_security","latest_date",
      "today_total","yesterday_total",
      "daily_return_pct","d3_return_pct","w1_return_pct",
      "mtd_return_pct","m1_return_pct","m3_return_pct",
      "m6_return_pct","fytd_return_pct"
    ],
  });
});

// 8) Fund Ticker Level
app.get("/api/ticker", async (req, res) => {
  // filters: fund_ticker; date_from/date_to
  await queryView(res, "fund_ticker_level_summary", req, {
    allowedFilterCols: ["fund_ticker"],
    allowedSortCols: [
      "fund_ticker","latest_date",
      "today_total","yesterday_total",
      "daily_return_pct","d3_return_pct","w1_return_pct",
      "mtd_return_pct","m1_return_pct","m3_return_pct",
      "m6_return_pct","fytd_return_pct"
    ],
  });
});

// -------------- START --------------
const PORT = process.env.PORT;
app.listen(PORT, () => {
  console.log(`API server running on http://localhost:${PORT}`);
});
