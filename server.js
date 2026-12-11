const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const DATABASE_URL = process.env.DATABASE_URL || '';
const DB_PATH = path.join(__dirname, 'data', 'db.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

const DEFAULT_DATA = {
  complaints: [],
  wasteRoutes: [
    { id: 'WR-01', ward: 'Ward 1 - Gandhi Nagar', vehicleId: 'GP-SWM-01', workerName: 'Unassigned', scheduledTime: '07:00 AM', actualTime: 'Pending', status: 'Pending', wetWasteKg: 0, dryWasteKg: 0, householdsCovered: 0, totalHouseholds: 180, lastUpdated: null },
    { id: 'WR-02', ward: 'Ward 2 - Ambedkar Colony', vehicleId: 'GP-SWM-01', workerName: 'Unassigned', scheduledTime: '08:30 AM', actualTime: 'Pending', status: 'Pending', wetWasteKg: 0, dryWasteKg: 0, householdsCovered: 0, totalHouseholds: 155, lastUpdated: null },
    { id: 'WR-03', ward: 'Ward 3 - Lake View', vehicleId: 'GP-SWM-02', workerName: 'Unassigned', scheduledTime: '07:30 AM', actualTime: 'Pending', status: 'Pending', wetWasteKg: 0, dryWasteKg: 0, householdsCovered: 0, totalHouseholds: 140, lastUpdated: null },
    { id: 'WR-04', ward: 'Ward 4 - Market Chowk', vehicleId: 'GP-SWM-03', workerName: 'Unassigned', scheduledTime: '06:30 AM', actualTime: 'Pending', status: 'Pending', wetWasteKg: 0, dryWasteKg: 0, householdsCovered: 0, totalHouseholds: 210, lastUpdated: null },
    { id: 'WR-05', ward: 'Ward 5 - Kisan Basti', vehicleId: 'GP-SWM-02', workerName: 'Unassigned', scheduledTime: '09:30 AM', actualTime: 'Pending', status: 'Pending', wetWasteKg: 0, dryWasteKg: 0, householdsCovered: 0, totalHouseholds: 125, lastUpdated: null },
    { id: 'WR-06', ward: 'Ward 6 - Temple Road', vehicleId: 'GP-SWM-03', workerName: 'Unassigned', scheduledTime: '08:45 AM', actualTime: 'Pending', status: 'Pending', wetWasteKg: 0, dryWasteKg: 0, householdsCovered: 0, totalHouseholds: 130, lastUpdated: null }
  ],
  missedPickups: [],
  civicIssues: [],
  schemes: [],
  schemeApplications: []
};

let pgPool = null;
let pgReadyPromise = null;

if (DATABASE_URL) {
  const { Pool } = require('pg');
  const isLocalDb = DATABASE_URL.includes('localhost') || DATABASE_URL.includes('127.0.0.1');
  pgPool = new Pool({
    connectionString: DATABASE_URL,
    ssl: isLocalDb ? false : { rejectUnauthorized: false }
  });
}

async function ensurePgTable() {
  if (!pgPool) return;
  if (!pgReadyPromise) {
    pgReadyPromise = (async () => {
      await pgPool.query(`
        CREATE TABLE IF NOT EXISTS gramsetu_store (
          id TEXT PRIMARY KEY,
          data JSONB NOT NULL,
          updated_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);
      const res = await pgPool.query('SELECT data FROM gramsetu_store WHERE id = $1', ['main']);
      if (res.rows.length === 0) {
        await pgPool.query(
          'INSERT INTO gramsetu_store (id, data) VALUES ($1, $2::jsonb)',
          ['main', JSON.stringify(DEFAULT_DATA)]
        );
      }
    })();
  }
  return pgReadyPromise;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

async function readDb() {
  if (pgPool) {
    await ensurePgTable();
    const res = await pgPool.query('SELECT data FROM gramsetu_store WHERE id = $1', ['main']);
    return res.rows[0]?.data || JSON.parse(JSON.stringify(DEFAULT_DATA));
  }
  if (!fs.existsSync(DB_PATH)) {
    fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
    fs.writeFileSync(DB_PATH, JSON.stringify(DEFAULT_DATA, null, 2), 'utf8');
  }
  const raw = fs.readFileSync(DB_PATH, 'utf8');
  return JSON.parse(raw);
}

async function writeDb(data) {
  if (pgPool) {
    await ensurePgTable();
    await pgPool.query(
      `INSERT INTO gramsetu_store (id, data, updated_at)
       VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
      ['main', JSON.stringify(data)]
    );
    return;
  }
  fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2), 'utf8');
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization'
  });
  res.end(JSON.stringify(payload));
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk.toString();
      if (body.length > 1e6) {
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      if (!body.trim()) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch (err) {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function nextId(prefix, items) {
  const maxNum = items.reduce((max, item) => {
    const parts = String(item.id || '').split('-');
    const n = parseInt(parts[parts.length - 1], 10);
    return Number.isFinite(n) && n > max ? n : max;
  }, 1000);
  return `${prefix}-${maxNum + 1}`;
}

function computeStats(db) {
  const totalComplaints = db.complaints.length;
  const resolvedComplaints = db.complaints.filter((c) => c.status === 'Resolved').length;

  const totalRoutes = db.wasteRoutes.length;
  const completedRoutes = db.wasteRoutes.filter((r) => r.status === 'Completed').length;
  const totalHouseholds = db.wasteRoutes.reduce((s, r) => s + (r.totalHouseholds || 0), 0);
  const coveredHouseholds = db.wasteRoutes.reduce((s, r) => s + (r.householdsCovered || 0), 0);
  const totalWetKg = db.wasteRoutes.reduce((s, r) => s + (r.wetWasteKg || 0), 0);
  const totalDryKg = db.wasteRoutes.reduce((s, r) => s + (r.dryWasteKg || 0), 0);

  const totalCivic = db.civicIssues.length;
  const fixedCivic = db.civicIssues.filter((i) => i.status === 'Fixed').length;

  const totalApplications = db.schemeApplications.length;
  const approvedOrDisbursed = db.schemeApplications.filter(
    (a) => a.status === 'Block Approved' || a.status === 'Disbursed'
  ).length;

  return {
    complaints: { total: totalComplaints, resolved: resolvedComplaints },
    waste: {
      totalRoutes,
      completedRoutes,
      coveragePercent: totalHouseholds ? Math.round((coveredHouseholds / totalHouseholds) * 100) : 0,
      totalWetKg,
      totalDryKg,
      openMissedPickups: db.missedPickups.filter((m) => m.status === 'Open').length
    },
    civic: {
      total: totalCivic,
      fixed: fixedCivic,
      open: totalCivic - fixedCivic
    },
    schemes: {
      totalSchemes: db.schemes.length,
      totalApplications,
      approvedOrDisbursed
    }
  };
}

async function handleApi(req, res, pathname) {
  const method = req.method;

  if (method === 'OPTIONS') {
    return sendJson(res, 204, {});
  }

  if (method === 'GET' && pathname === '/api/health') {
    return sendJson(res, 200, { ok: true, storage: pgPool ? 'postgres' : 'file' });
  }

  if (method === 'POST' && pathname === '/api/admin/login') {
    const body = await parseBody(req);
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '').trim();
    const admins = {
      'admin@gramsetu.gov.in': { name: 'Meena Kumari', role: 'Panchayat Secretary' },
      'sarpanch@gramsetu.gov.in': { name: 'Suresh Tiwari', role: 'Sarpanch (Gram Panchayat)' }
    };
    const officer = admins[email];
    if (!officer || password !== 'panchayat123') {
      return sendJson(res, 401, { error: 'Invalid Panchayat official credentials.' });
    }
    return sendJson(res, 200, {
      token: 'gp-admin-session-2026',
      officer: { email, ...officer }
    });
  }

  if (method === 'GET' && pathname === '/api/overview') {
    const db = await readDb();
    return sendJson(res, 200, { stats: computeStats(db), ...db });
  }

  // 1. Gram Panchayat Complaints
  if (method === 'GET' && pathname === '/api/complaints') {
    const db = await readDb();
    return sendJson(res, 200, db.complaints);
  }

  if (method === 'POST' && pathname === '/api/complaints') {
    const body = await parseBody(req);
    if (!body.citizenName || !body.ward || !body.category || !body.subject || !body.description) {
      return sendJson(res, 400, { error: 'Please fill all required complaint fields.' });
    }
    const db = await readDb();
    const now = new Date().toISOString();
    const record = {
      id: nextId('GP-2026', db.complaints),
      citizenName: String(body.citizenName).trim(),
      phone: String(body.phone || '').trim(),
      ward: String(body.ward).trim(),
      category: String(body.category).trim(),
      priority: String(body.priority || 'Medium').trim(),
      subject: String(body.subject).trim(),
      description: String(body.description).trim(),
      status: 'Submitted',
      assignedOfficer: 'Pending Assignment',
      remarks: 'Complaint registered in Gram Panchayat digital log.',
      createdAt: now,
      updatedAt: now
    };
    db.complaints.unshift(record);
    await writeDb(db);
    return sendJson(res, 201, record);
  }

  if (method === 'PATCH' && pathname.startsWith('/api/complaints/')) {
    const id = decodeURIComponent(pathname.replace('/api/complaints/', ''));
    const body = await parseBody(req);
    const db = await readDb();
    const item = db.complaints.find((c) => c.id === id);
    if (!item) return sendJson(res, 404, { error: 'Complaint not found.' });

    if (body.status) item.status = String(body.status).trim();
    if (body.assignedOfficer !== undefined) item.assignedOfficer = String(body.assignedOfficer).trim();
    if (body.remarks !== undefined) item.remarks = String(body.remarks).trim();
    item.updatedAt = new Date().toISOString();
    await writeDb(db);
    return sendJson(res, 200, item);
  }

  // 2. Public Waste Collection Monitoring
  if (method === 'GET' && pathname === '/api/waste') {
    const db = await readDb();
    return sendJson(res, 200, { routes: db.wasteRoutes, missedPickups: db.missedPickups });
  }

  if (method === 'POST' && pathname === '/api/waste/missed') {
    const body = await parseBody(req);
    if (!body.ward || !body.reporterName || !body.landmark) {
      return sendJson(res, 400, { error: 'Ward, name, and landmark are required.' });
    }
    const db = await readDb();
    const record = {
      id: nextId('MP', db.missedPickups.length ? db.missedPickups : [{ id: 'MP-500' }]),
      ward: String(body.ward).trim(),
      reporterName: String(body.reporterName).trim(),
      landmark: String(body.landmark).trim(),
      notes: String(body.notes || '').trim(),
      status: 'Open',
      createdAt: new Date().toISOString()
    };
    db.missedPickups.unshift(record);
    await writeDb(db);
    return sendJson(res, 201, record);
  }

  if (method === 'PATCH' && pathname.startsWith('/api/waste/missed/')) {
    const id = decodeURIComponent(pathname.replace('/api/waste/missed/', ''));
    const body = await parseBody(req);
    const db = await readDb();
    const item = db.missedPickups.find((m) => m.id === id);
    if (!item) return sendJson(res, 404, { error: 'Missed pickup record not found.' });
    if (body.status) item.status = String(body.status).trim();
    await writeDb(db);
    return sendJson(res, 200, item);
  }

  if (method === 'PATCH' && pathname.startsWith('/api/waste/')) {
    const id = decodeURIComponent(pathname.replace('/api/waste/', ''));
    const body = await parseBody(req);
    const db = await readDb();
    const route = db.wasteRoutes.find((r) => r.id === id);
    if (!route) return sendJson(res, 404, { error: 'Waste route not found.' });

    if (body.status) route.status = String(body.status).trim();
    if (body.actualTime !== undefined) route.actualTime = String(body.actualTime).trim();
    if (body.wetWasteKg !== undefined) route.wetWasteKg = Math.max(0, Number(body.wetWasteKg) || 0);
    if (body.dryWasteKg !== undefined) route.dryWasteKg = Math.max(0, Number(body.dryWasteKg) || 0);
    if (body.householdsCovered !== undefined) {
      route.householdsCovered = Math.min(route.totalHouseholds, Math.max(0, Number(body.householdsCovered) || 0));
    }
    if (route.status === 'Completed' && route.householdsCovered === 0) {
      route.householdsCovered = route.totalHouseholds;
    }
    route.lastUpdated = new Date().toISOString();
    await writeDb(db);
    return sendJson(res, 200, route);
  }

  // 3. Civic Issues (Potholes, Streetlights, Drainage)
  if (method === 'GET' && pathname === '/api/civic') {
    const db = await readDb();
    return sendJson(res, 200, db.civicIssues);
  }

  if (method === 'POST' && pathname === '/api/civic') {
    const body = await parseBody(req);
    if (!body.issueType || !body.ward || !body.location || !body.reporterName || !body.description) {
      return sendJson(res, 400, { error: 'Please fill all required civic issue fields.' });
    }
    const db = await readDb();
    const now = new Date().toISOString();
    const record = {
      id: nextId('CIV-2026', db.civicIssues.length ? db.civicIssues : [{ id: 'CIV-2026-200' }]),
      issueType: String(body.issueType).trim(),
      ward: String(body.ward).trim(),
      location: String(body.location).trim(),
      severity: String(body.severity || 'Medium').trim(),
      reporterName: String(body.reporterName).trim(),
      phone: String(body.phone || '').trim(),
      description: String(body.description).trim(),
      status: 'Reported',
      assignedCrew: 'Unassigned',
      resolutionNote: 'Issue logged; awaiting field inspection.',
      createdAt: now,
      updatedAt: now
    };
    db.civicIssues.unshift(record);
    await writeDb(db);
    return sendJson(res, 201, record);
  }

  if (method === 'PATCH' && pathname.startsWith('/api/civic/')) {
    const id = decodeURIComponent(pathname.replace('/api/civic/', ''));
    const body = await parseBody(req);
    const db = await readDb();
    const issue = db.civicIssues.find((i) => i.id === id);
    if (!issue) return sendJson(res, 404, { error: 'Civic issue not found.' });

    if (body.status) issue.status = String(body.status).trim();
    if (body.assignedCrew !== undefined) issue.assignedCrew = String(body.assignedCrew).trim();
    if (body.resolutionNote !== undefined) issue.resolutionNote = String(body.resolutionNote).trim();
    issue.updatedAt = new Date().toISOString();
    await writeDb(db);
    return sendJson(res, 200, issue);
  }

  // 4. Scholarships & SHG Government Schemes
  if (method === 'GET' && pathname === '/api/schemes') {
    const db = await readDb();
    return sendJson(res, 200, { schemes: db.schemes, applications: db.schemeApplications });
  }

  if (method === 'POST' && pathname === '/api/schemes') {
    const body = await parseBody(req);
    if (!body.title || !body.category || !body.provider || !body.benefit || !body.eligibility) {
      return sendJson(res, 400, { error: 'Please fill all required scheme fields.' });
    }
    const db = await readDb();
    const record = {
      id: nextId('SCH', db.schemes.length ? db.schemes : [{ id: 'SCH-00' }]),
      title: String(body.title).trim(),
      category: String(body.category).trim(),
      provider: String(body.provider).trim(),
      benefit: String(body.benefit).trim(),
      eligibility: String(body.eligibility).trim(),
      documents: String(body.documents || 'Aadhaar, SHG Card, Bank Passbook').trim(),
      deadline: String(body.deadline || 'Rolling').trim()
    };
    db.schemes.unshift(record);
    await writeDb(db);
    return sendJson(res, 201, record);
  }

  if (method === 'POST' && pathname === '/api/schemes/apply') {
    const body = await parseBody(req);
    if (!body.schemeId || !body.applicantName || !body.shgName || !body.ward || !body.purpose) {
      return sendJson(res, 400, { error: 'Please complete all required SHG / scholarship application fields.' });
    }
    const db = await readDb();
    const scheme = db.schemes.find((s) => s.id === body.schemeId);
    if (!scheme) return sendJson(res, 404, { error: 'Selected scheme not found.' });

    const record = {
      id: nextId('APP-2026', db.schemeApplications.length ? db.schemeApplications : [{ id: 'APP-2026-300' }]),
      schemeId: scheme.id,
      schemeTitle: scheme.title,
      applicantName: String(body.applicantName).trim(),
      shgName: String(body.shgName).trim(),
      ward: String(body.ward).trim(),
      phone: String(body.phone || '').trim(),
      purpose: String(body.purpose).trim(),
      requestedAmount: String(body.requestedAmount || 'As per scheme norms').trim(),
      status: 'Submitted',
      remarks: 'Application received for Gram Sabha verification.',
      createdAt: new Date().toISOString()
    };
    db.schemeApplications.unshift(record);
    await writeDb(db);
    return sendJson(res, 201, record);
  }

  if (method === 'PATCH' && pathname.startsWith('/api/schemes/applications/')) {
    const id = decodeURIComponent(pathname.replace('/api/schemes/applications/', ''));
    const body = await parseBody(req);
    const db = await readDb();
    const app = db.schemeApplications.find((a) => a.id === id);
    if (!app) return sendJson(res, 404, { error: 'Application not found.' });

    if (body.status) app.status = String(body.status).trim();
    if (body.remarks !== undefined) app.remarks = String(body.remarks).trim();
    await writeDb(db);
    return sendJson(res, 200, app);
  }

  return sendJson(res, 404, { error: `API endpoint not found: ${method} ${pathname}` });
}

function serveStatic(req, res, pathname) {
  const safePath = pathname === '/' ? '/index.html' : pathname;
  const filePath = path.join(PUBLIC_DIR, path.normalize(safePath).replace(/^(\.\.[\/\\])+/, ''));

  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  fs.readFile(filePath, (err, content) => {
    if (err) {
      if (err.code === 'ENOENT') {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        return res.end('Not Found');
      }
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      return res.end('Internal Server Error');
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    res.end(content);
  });
}

const server = http.createServer(async (req, res) => {
  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = parsedUrl.pathname.replace(/\/+$/, '') || '/';

  try {
    if (pathname.startsWith('/api/')) {
      await handleApi(req, res, pathname);
    } else {
      serveStatic(req, res, pathname);
    }
  } catch (err) {
    console.error('Server error:', err);
    sendJson(res, 500, { error: err.message || 'Internal Server Error' });
  }
});

server.listen(PORT, () => {
  console.log(`GramSetu Portal running at http://localhost:${PORT} (storage: ${pgPool ? 'postgres' : 'file'})`);
});
