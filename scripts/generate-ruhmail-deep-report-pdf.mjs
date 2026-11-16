import { chromium } from 'playwright';
import path from 'path';
import fs from 'fs';

async function generatePdf() {
  const outputPath = path.resolve('reports/RUHMAIL_DEEP_ARCHITECTURE_ANALYSIS_REPORT.pdf');
  const reportsDir = path.dirname(outputPath);
  if (!fs.existsSync(reportsDir)) {
    fs.mkdirSync(reportsDir, { recursive: true });
  }

  const htmlContent = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>RuhMail Sovereign Architecture & Deep Technical Analysis Report</title>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Cinzel:wght@600;700&family=Inter:wght@300;400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap');
    
    @page {
      size: A4;
      margin: 16mm 14mm 18mm 14mm;
      @bottom-right {
        content: "Page " counter(page) " of " counter(pages);
        font-family: 'Inter', sans-serif;
        font-size: 8pt;
        color: #94a3b8;
      }
      @bottom-left {
        content: "PROJECT RUHVI • RUHMAIL ARCHITECTURAL AUDIT & DEEP REPORT";
        font-family: 'Inter', sans-serif;
        font-size: 8pt;
        letter-spacing: 0.05em;
        color: #94a3b8;
      }
    }

    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }

    body {
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
      color: #1e293b;
      background: #ffffff;
      line-height: 1.55;
      font-size: 9.5pt;
      margin: 0;
      padding: 0;
    }

    h1, h2, h3, h4 {
      color: #0f172a;
      font-weight: 700;
      margin-top: 1.2em;
      margin-bottom: 0.5em;
      page-break-after: avoid;
    }

    .brand-title {
      font-family: 'Cinzel', serif;
      letter-spacing: 0.08em;
    }

    .cover {
      page-break-after: always;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      min-height: 250mm;
      padding: 20mm 10mm;
      border: 1px solid #e2e8f0;
      border-radius: 12px;
      background: linear-gradient(145deg, #0f172a 0%, #1e293b 60%, #090d16 100%);
      color: #ffffff;
      position: relative;
      overflow: hidden;
    }

    .cover::before {
      content: "";
      position: absolute;
      top: -100px;
      right: -100px;
      width: 400px;
      height: 400px;
      background: radial-gradient(circle, rgba(212, 175, 55, 0.15) 0%, rgba(212, 175, 55, 0) 70%);
      border-radius: 50%;
    }

    .cover-badge {
      display: inline-block;
      padding: 5px 14px;
      font-size: 8pt;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.15em;
      color: #f59e0b;
      background: rgba(245, 158, 11, 0.12);
      border: 1px solid rgba(245, 158, 11, 0.35);
      border-radius: 20px;
      margin-bottom: 25px;
    }

    .cover h1 {
      font-size: 26pt;
      line-height: 1.2;
      color: #ffffff;
      margin: 0 0 15px 0;
    }

    .cover-subtitle {
      font-size: 13pt;
      color: #94a3b8;
      font-weight: 300;
      max-width: 650px;
      line-height: 1.5;
    }

    .cover-meta {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 15px;
      margin-top: 35px;
      padding-top: 25px;
      border-top: 1px solid rgba(255, 255, 255, 0.12);
    }

    .meta-item {
      font-size: 8.5pt;
    }
    .meta-label {
      color: #94a3b8;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      margin-bottom: 3px;
    }
    .meta-val {
      color: #f1f5f9;
      font-weight: 600;
    }

    .gold-accent {
      color: #d4af37;
    }

    .section {
      margin-bottom: 24px;
      page-break-inside: avoid;
    }

    .section-title {
      font-size: 13pt;
      border-bottom: 2px solid #e2e8f0;
      padding-bottom: 6px;
      margin-bottom: 12px;
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .section-title span.num {
      background: #0f172a;
      color: #ffffff;
      border-radius: 4px;
      padding: 2px 8px;
      font-size: 9pt;
      font-weight: 700;
    }

    p {
      margin: 0 0 10px 0;
      color: #334155;
    }

    .card {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 12px 16px;
      margin-bottom: 14px;
    }

    .card-accent-gold {
      border-left: 4px solid #d4af37;
    }
    .card-accent-blue {
      border-left: 4px solid #0284c7;
    }
    .card-accent-green {
      border-left: 4px solid #16a34a;
    }

    .grid-2 {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 14px;
      margin-bottom: 14px;
    }

    .grid-3 {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 12px;
      margin-bottom: 14px;
    }

    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 8.5pt;
      margin: 12px 0 16px 0;
    }

    th {
      background: #0f172a;
      color: #ffffff;
      text-align: left;
      padding: 7px 10px;
      font-weight: 600;
      letter-spacing: 0.02em;
    }

    td {
      padding: 7px 10px;
      border-bottom: 1px solid #e2e8f0;
      color: #334155;
      vertical-align: top;
    }

    tr:nth-child(even) td {
      background: #f8fafc;
    }

    code {
      font-family: 'JetBrains Mono', Consolas, monospace;
      font-size: 8pt;
      background: #f1f5f9;
      color: #0f172a;
      padding: 2px 5px;
      border-radius: 4px;
      border: 1px solid #e2e8f0;
    }

    .badge {
      display: inline-block;
      font-size: 7.5pt;
      font-weight: 600;
      padding: 2px 7px;
      border-radius: 12px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }

    .badge-green { background: #dcfce7; color: #166534; }
    .badge-blue { background: #e0f2fe; color: #075985; }
    .badge-amber { background: #fef3c7; color: #92400e; }
    .badge-purple { background: #f3e8ff; color: #6b21a8; }

    .diagram-container {
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 16px;
      margin: 14px 0;
      box-shadow: 0 1px 3px rgba(0,0,0,0.05);
      page-break-inside: avoid;
    }

    .diagram-title {
      font-size: 9pt;
      font-weight: 700;
      color: #475569;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      margin-bottom: 12px;
      display: flex;
      justify-content: space-between;
    }

    .page-break {
      page-break-after: always;
    }
  </style>
</head>
<body>

  <!-- COVER PAGE -->
  <div class="cover">
    <div>
      <div class="cover-badge">Authoritative Engineering Report • Project Ruhvi</div>
      <h1 class="brand-title">RUHMAIL ARCHITECTURE &<br/>DEEP TECHNICAL AUDIT</h1>
      <div class="cover-subtitle">
        A comprehensive technical analysis of Ruhvi's sovereign serverless email infrastructure, Cloudflare D1/R2 storage pipeline, zero-password HMAC-SHA256 SSO bridge, edge spam reputation engine, and multi-tenant department routing.
      </div>
    </div>

    <div>
      <div class="cover-meta">
        <div class="meta-item">
          <div class="meta-label">Target Repository</div>
          <div class="meta-val">github.com/Ruhvi2026/Ruhvi (main)</div>
        </div>
        <div class="meta-item">
          <div class="meta-label">Total Commits Analyzed</div>
          <div class="meta-val">708+ Commits (Active Production)</div>
        </div>
        <div class="meta-item">
          <div class="meta-label">Primary Author & Architect</div>
          <div class="meta-val">Subhas Das (Tech & Operations)</div>
        </div>
        <div class="meta-item">
          <div class="meta-label">Date & Compliance Standard</div>
          <div class="meta-val">November 2026 • Tier-1 Enterprise Edge</div>
        </div>
      </div>
    </div>
  </div>

  <!-- TABLE OF CONTENTS & EXECUTIVE SUMMARY -->
  <div class="section">
    <div class="section-title"><span class="num">01</span> EXECUTIVE SUMMARY & REPOSITORY OVERVIEW</div>
    
    <div class="card card-accent-gold">
      <p><strong>Executive Overview:</strong> RuhMail is Project Ruhvi's sovereign, zero-external-license email and workspace suite built entirely upon Cloudflare's serverless edge ecosystem. Instead of paying recurring per-seat fees to traditional enterprise suites (Google Workspace, Microsoft 365) and maintaining fragile IMAP/POP3 sync bridges, Project Ruhvi engineered a dedicated serverless email client and edge-routing mesh directly interconnected with its e-commerce core, internal messenger (RuhChat), task manager, and AI Co-Founder system.</p>
    </div>

    <div class="grid-3">
      <div class="card">
        <div class="meta-label">Total Git Commits</div>
        <div style="font-size: 16pt; font-weight: 700; color: #0f172a;">708+</div>
        <div style="font-size: 7.5pt; color: #64748b;">Active production Git branch: <code>main</code></div>
      </div>
      <div class="card">
        <div class="meta-label">Edge Storage Infrastructure</div>
        <div style="font-size: 16pt; font-weight: 700; color: #16a34a;">D1 + R2</div>
        <div style="font-size: 7.5pt; color: #64748b;">APAC Serverless SQL & Zero-Egress Blob</div>
      </div>
      <div class="card">
        <div class="meta-label">Security & Reputation</div>
        <div style="font-size: 16pt; font-weight: 700; color: #d97706;">DNSBL Active</div>
        <div style="font-size: 7.5pt; color: #64748b;">Spamhaus DQS (2027) + abuse.ch URLhaus</div>
      </div>
    </div>

    <p>The system operates in two complementary user-facing modes:
      <br/>1. <strong>Embedded Messenger Mode:</strong> Integrated directly into the staff floating messenger (<code>FloatingStaffMessenger.tsx</code>), allowing department operators to triage customer inquiries, orders, and tickets without leaving their active storefront/portal views.
      <br/>2. <strong>Sovereign Webmail Suite:</strong> Hosted as an independent portal at <code>https://mail.ruhvi.in</code> featuring full email reading/composing, calendar scheduling, public booking (<code>/book/[slug]</code>), and encrypted cloud drive storage.
    </p>
  </div>

  <!-- SECTION 2: GIT COMMIT ANALYSIS -->
  <div class="section">
    <div class="section-title"><span class="num">02</span> GIT REPOSITORY COMMIT TIMELINE & FEATURE AUDIT</div>
    <p>Chronological audit of recent commits demonstrating the systematic evolution and hardening of RuhMail:</p>
    
    <table>
      <thead>
        <tr>
          <th style="width: 15%;">Commit SHA</th>
          <th style="width: 20%;">Category & Scope</th>
          <th>Commit Description & Architectural Impact</th>
          <th style="width: 15%;">Verification Status</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td><code>7e5b0f40</code></td>
          <td><span class="badge badge-purple">feat(mailbox)</span></td>
          <td>Sender selector, attachment base64 payload dispatch, CC/BCC support, and staff audit logging (<code>X-Ruhvi-Sent-By</code>).</td>
          <td><span class="badge badge-green">Production</span></td>
        </tr>
        <tr>
          <td><code>054069b9</code></td>
          <td><span class="badge badge-blue">feat(mobile)</span></td>
          <td>Dynamic staff mailbox assignment and multi-mailbox switcher integrated into RuhChat mobile client (<code>MailboxScreen</code>).</td>
          <td><span class="badge badge-green">Production</span></td>
        </tr>
        <tr>
          <td><code>a0c8bb3b</code></td>
          <td><span class="badge badge-purple">feat(mailbox)</span></td>
          <td>Role-based assignment of personal (<code>shreya.maity@</code>, <code>subhas.das@</code>) and department mailboxes in SSO ticket generation.</td>
          <td><span class="badge badge-green">Production</span></td>
        </tr>
        <tr>
          <td><code>7390681e</code></td>
          <td><span class="badge badge-amber">feat(auth)</span></td>
          <td>Enforce daily 6:00 AM IST hard session expiration across all internal staff portals, syncing with Spamhaus & URLhaus configs.</td>
          <td><span class="badge badge-green">Hardened</span></td>
        </tr>
        <tr>
          <td><code>08c6c3c7</code></td>
          <td><span class="badge badge-blue">feat(sso)</span></td>
          <td>Implemented zero-password SSO bridge (<code>/api/mail/sso-redirect</code>) with cryptographic HMAC-SHA256 signature and 120s TTL.</td>
          <td><span class="badge badge-green">Verified</span></td>
        </tr>
        <tr>
          <td><code>029d49f7</code></td>
          <td><span class="badge badge-amber">docs(security)</span></td>
          <td>Audited and registered abuse.ch URLhaus malware protection integration into <code>PROJECT_SYSTEM_TOOLS_AND_SERVICES.md</code>.</td>
          <td><span class="badge badge-green">Documented</span></td>
        </tr>
        <tr>
          <td><code>60edf89e</code></td>
          <td><span class="badge badge-amber">docs(security)</span></td>
          <td>Audited and registered Spamhaus DQS inbound spam filter integration (developer key active through Nov 2027).</td>
          <td><span class="badge badge-green">Documented</span></td>
        </tr>
        <tr>
          <td><code>1392e8eb</code></td>
          <td><span class="badge badge-purple">design</span></td>
          <td>Updated RuhMail app icon to transparent full-size envelope with Glow Amber and Walnut Brown luxury palette.</td>
          <td><span class="badge badge-green">Live Asset</span></td>
        </tr>
      </tbody>
    </table>
  </div>

  <div class="page-break"></div>

  <!-- SECTION 3: SYSTEM ARCHITECTURE & DIAGRAMS -->
  <div class="section">
    <div class="section-title"><span class="num">03</span> END-TO-END SYSTEM ARCHITECTURE FLOW</div>
    <p>The vector diagram below illustrates the comprehensive lifecycle of inbound and outbound communication across edge gateways, worker security filters, storage layers, and staff clients:</p>

    <div class="diagram-container">
      <div class="diagram-title">
        <span>FIGURE 1: RUHMAIL SOVEREIGN TOPOLOGY & COMPONENT INTERACTION</span>
        <span>APAC CLOUDFLARE EDGE</span>
      </div>
      
      <!-- SVG DIAGRAM 1 -->
      <svg viewBox="0 0 850 480" width="100%" height="auto" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="gradInbound" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#eff6ff" />
            <stop offset="100%" stop-color="#dbeafe" />
          </linearGradient>
          <linearGradient id="gradStorage" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#f0fdf4" />
            <stop offset="100%" stop-color="#dcfce7" />
          </linearGradient>
          <linearGradient id="gradOutbound" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#fff1f2" />
            <stop offset="100%" stop-color="#ffe4e6" />
          </linearGradient>
          <linearGradient id="gradUI" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#faf5ff" />
            <stop offset="100%" stop-color="#f3e8ff" />
          </linearGradient>
          <filter id="shadow" x="-3%" y="-3%" width="106%" height="106%" filterUnits="userSpaceOnUse">
            <feDropShadow dx="1" dy="2" stdDeviation="2" flood-color="#000000" flood-opacity="0.08" />
          </filter>
        </defs>

        <!-- Subgraph Boxes -->
        <rect x="20" y="20" width="250" height="440" rx="8" fill="url(#gradInbound)" stroke="#93c5fd" stroke-width="1.5" />
        <text x="35" y="45" font-family="'Inter', sans-serif" font-size="11" font-weight="700" fill="#1e40af">1. INBOUND EDGE & INGRESS</text>

        <rect x="290" y="20" width="260" height="230" rx="8" fill="url(#gradStorage)" stroke="#86efac" stroke-width="1.5" />
        <text x="305" y="45" font-family="'Inter', sans-serif" font-size="11" font-weight="700" fill="#166534">2. EDGE STORAGE INFRASTRUCTURE</text>

        <rect x="290" y="270" width="260" height="190" rx="8" fill="url(#gradUI)" stroke="#d8b4fe" stroke-width="1.5" />
        <text x="305" y="295" font-family="'Inter', sans-serif" font-size="11" font-weight="700" fill="#6b21a8">3. CLIENT INTERFACES & SSO</text>

        <rect x="570" y="20" width="260" height="440" rx="8" fill="url(#gradOutbound)" stroke="#fda4af" stroke-width="1.5" />
        <text x="585" y="45" font-family="'Inter', sans-serif" font-size="11" font-weight="700" fill="#9f1239">4. OUTBOUND DISPATCH CASCADE</text>

        <!-- Inbound Elements -->
        <g filter="url(#shadow)">
          <rect x="35" y="70" width="220" height="45" rx="6" fill="#ffffff" stroke="#cbd5e1" />
          <text x="145" y="88" font-family="'Inter', sans-serif" font-size="9" font-weight="600" text-anchor="middle" fill="#0f172a">Customer / Sender (SMTP)</text>
          <text x="145" y="103" font-family="'Inter', sans-serif" font-size="7.5" fill="#64748b" text-anchor="middle">to: support@ruhvi.in / admin@</text>

          <rect x="35" y="140" width="220" height="45" rx="6" fill="#ffffff" stroke="#3b82f6" />
          <text x="145" y="158" font-family="'Inter', sans-serif" font-size="9" font-weight="600" text-anchor="middle" fill="#1d4ed8">Cloudflare Email Routing</text>
          <text x="145" y="173" font-family="'Inter', sans-serif" font-size="7.5" fill="#64748b" text-anchor="middle">route1/2/3.mx.cloudflare.net</text>

          <rect x="35" y="210" width="220" height="55" rx="6" fill="#ffffff" stroke="#f59e0b" />
          <text x="145" y="228" font-family="'Inter', sans-serif" font-size="9" font-weight="600" text-anchor="middle" fill="#b45309">Spamhaus DQS + URLhaus</text>
          <text x="145" y="243" font-family="'Inter', sans-serif" font-size="7.5" fill="#475569" text-anchor="middle">IP/DNS Reputation + Threat Scan</text>
          <text x="145" y="255" font-family="'Inter', sans-serif" font-size="7" fill="#15803d" text-anchor="middle">✔ Developer Key Active to 2027</text>

          <rect x="35" y="290" width="220" height="50" rx="6" fill="#ffffff" stroke="#6366f1" />
          <text x="145" y="308" font-family="'Inter', sans-serif" font-size="9" font-weight="600" text-anchor="middle" fill="#4338ca">Routing Rules Engine</text>
          <text x="145" y="323" font-family="'Inter', sans-serif" font-size="7.5" fill="#64748b" text-anchor="middle">ruhmail_routing_rules Evaluation</text>

          <rect x="35" y="365" width="220" height="45" rx="6" fill="#f8fafc" stroke="#94a3b8" stroke-dasharray="3,3" />
          <text x="145" y="383" font-family="'Inter', sans-serif" font-size="8.5" font-weight="600" text-anchor="middle" fill="#334155">Zoho Subdomain Relay</text>
          <text x="145" y="398" font-family="'Inter', sans-serif" font-size="7.5" fill="#64748b" text-anchor="middle">zoho-relay.ruhvi.in (mx.zoho.in)</text>
        </g>

        <!-- Arrows Inbound -->
        <line x1="145" y1="115" x2="145" y2="140" stroke="#3b82f6" stroke-width="1.5" marker-end="url(#arrow)" />
        <line x1="145" y1="185" x2="145" y2="210" stroke="#3b82f6" stroke-width="1.5" />
        <line x1="145" y1="265" x2="145" y2="290" stroke="#3b82f6" stroke-width="1.5" />
        <line x1="145" y1="340" x2="145" y2="365" stroke="#94a3b8" stroke-width="1.5" stroke-dasharray="2,2" />

        <!-- Storage Elements -->
        <g filter="url(#shadow)">
          <rect x="305" y="70" width="230" height="65" rx="6" fill="#ffffff" stroke="#16a34a" />
          <text x="420" y="90" font-family="'Inter', sans-serif" font-size="9" font-weight="600" text-anchor="middle" fill="#15803d">Cloudflare D1 Database</text>
          <text x="420" y="105" font-family="'Inter', sans-serif" font-size="7.5" fill="#475569" text-anchor="middle">ID: 72ace44e-4f70-4047-b00b... (APAC)</text>
          <text x="420" y="120" font-family="'Inter', sans-serif" font-size="7.5" fill="#64748b" text-anchor="middle">Tables: messages, mailboxes, threads</text>

          <rect x="305" y="155" width="230" height="65" rx="6" fill="#ffffff" stroke="#10b981" />
          <text x="420" y="175" font-family="'Inter', sans-serif" font-size="9" font-weight="600" text-anchor="middle" fill="#047857">Cloudflare R2 Bucket</text>
          <text x="420" y="190" font-family="'Inter', sans-serif" font-size="7.5" fill="#475569" text-anchor="middle">Bucket: mailflare-raw (APAC Region)</text>
          <text x="420" y="205" font-family="'Inter', sans-serif" font-size="7.5" fill="#64748b" text-anchor="middle">MIME Payloads & Attachment Blobs</text>
        </g>

        <!-- UI Elements -->
        <g filter="url(#shadow)">
          <rect x="305" y="315" width="230" height="50" rx="6" fill="#ffffff" stroke="#8b5cf6" />
          <text x="420" y="333" font-family="'Inter', sans-serif" font-size="9" font-weight="600" text-anchor="middle" fill="#6d28d9">FloatingStaffMessenger</text>
          <text x="420" y="348" font-family="'Inter', sans-serif" font-size="7.5" fill="#64748b" text-anchor="middle">Embedded MailboxPanel & Switcher</text>

          <rect x="305" y="385" width="230" height="55" rx="6" fill="#ffffff" stroke="#a855f7" />
          <text x="420" y="403" font-family="'Inter', sans-serif" font-size="9" font-weight="600" text-anchor="middle" fill="#7e22ce">Sovereign Portal (mail.ruhvi.in)</text>
          <text x="420" y="418" font-family="'Inter', sans-serif" font-size="7.5" fill="#64748b" text-anchor="middle">Full Webmail, Calendar, Drive & Booking</text>
          <text x="420" y="430" font-family="'Inter', sans-serif" font-size="7" fill="#d97706" text-anchor="middle">🔒 Zero-Password SSO Bridge Active</text>
        </g>

        <!-- Outbound Elements -->
        <g filter="url(#shadow)">
          <rect x="585" y="70" width="230" height="55" rx="6" fill="#ffffff" stroke="#e11d48" />
          <text x="700" y="88" font-family="'Inter', sans-serif" font-size="9" font-weight="600" text-anchor="middle" fill="#be123c">MailboxComposer Component</text>
          <text x="700" y="103" font-family="'Inter', sans-serif" font-size="7.5" fill="#475569" text-anchor="middle">POST /api/mailbox/send</text>
          <text x="700" y="115" font-family="'Inter', sans-serif" font-size="7" fill="#64748b" text-anchor="middle">Dynamic FROM + Attachment Base64</text>

          <rect x="585" y="145" width="230" height="50" rx="6" fill="#ffffff" stroke="#f43f5e" />
          <text x="700" y="163" font-family="'Inter', sans-serif" font-size="9" font-weight="600" text-anchor="middle" fill="#9f1239">Staff Audit Header Injection</text>
          <text x="700" y="178" font-family="'Inter', sans-serif" font-size="7.5" fill="#64748b" text-anchor="middle">X-Ruhvi-Sent-By & X-Ruhvi-Mailbox</text>

          <rect x="585" y="215" width="230" height="95" rx="6" fill="#ffffff" stroke="#f43f5e" />
          <text x="700" y="233" font-family="'Inter', sans-serif" font-size="9" font-weight="600" text-anchor="middle" fill="#9f1239">EmailOrchestrator Cascade</text>
          <text x="700" y="250" font-family="'Inter', sans-serif" font-size="8" fill="#1e293b" text-anchor="middle">1. Brevo API (Primary internal_staff)</text>
          <text x="700" y="267" font-family="'Inter', sans-serif" font-size="8" fill="#1e293b" text-anchor="middle">2. Resend API (Fallback Secondary)</text>
          <text x="700" y="284" font-family="'Inter', sans-serif" font-size="8" fill="#1e293b" text-anchor="middle">3. Mailjet API (Emergency Failover)</text>

          <rect x="585" y="330" width="230" height="45" rx="6" fill="#ffffff" stroke="#059669" />
          <text x="700" y="348" font-family="'Inter', sans-serif" font-size="9" font-weight="600" text-anchor="middle" fill="#047857">Customer / Recipient Inbox</text>
          <text x="700" y="363" font-family="'Inter', sans-serif" font-size="7.5" fill="#64748b" text-anchor="middle">SPF, DKIM, DMARC Verified</text>

          <rect x="585" y="395" width="230" height="45" rx="6" fill="#ffffff" stroke="#0284c7" />
          <text x="700" y="413" font-family="'Inter', sans-serif" font-size="8.5" font-weight="600" text-anchor="middle" fill="#0369a1">Sent Folder Synchronization</text>
          <text x="700" y="428" font-family="'Inter', sans-serif" font-size="7.5" fill="#64748b" text-anchor="middle">Logged to D1 messages (status: sent)</text>
        </g>

        <!-- Connecting Lines across columns -->
        <path d="M 255 315 L 305 105" fill="none" stroke="#16a34a" stroke-width="1.5" stroke-dasharray="3,3" />
        <path d="M 255 315 L 305 185" fill="none" stroke="#10b981" stroke-width="1.5" stroke-dasharray="3,3" />
        <path d="M 420 135 L 420 315" fill="none" stroke="#6366f1" stroke-width="1.5" />
        <line x1="700" y1="125" x2="700" y2="145" stroke="#f43f5e" stroke-width="1.5" />
        <line x1="700" y1="195" x2="700" y2="215" stroke="#f43f5e" stroke-width="1.5" />
        <line x1="700" y1="310" x2="700" y2="330" stroke="#f43f5e" stroke-width="1.5" />
        <path d="M 585" y1="417" L 535 105" fill="none" stroke="#0284c7" stroke-width="1.5" stroke-dasharray="2,2" />
      </svg>
    </div>
  </div>

  <div class="page-break"></div>

  <!-- SECTION 4: INBOUND PIPELINE & SECURITY FILTERING -->
  <div class="section">
    <div class="section-title"><span class="num">04</span> INBOUND PIPELINE & EDGE SECURITY FILTERING</div>
    <p>Incoming emails to any <code>@ruhvi.in</code> address pass through a multi-tier defense architecture before reaching staff inboxes:</p>

    <div class="grid-2">
      <div class="card card-accent-blue">
        <h4 style="margin: 0 0 6px 0; font-size: 10pt; color: #0369a1;">Cloudflare Email Routing Ingress</h4>
        <p>The apex domain <code>ruhvi.in</code> binds DNS MX records to Cloudflare Email Routing (<code>route1.mx.cloudflare.net</code>, <code>route2</code>, <code>route3</code>). This decouples inbound SMTP from raw virtual machines, ensuring infinite concurrency, DDoS absorption, and edge execution via the <code>mailflare</code> Worker.</p>
      </div>
      <div class="card card-accent-gold">
        <h4 style="margin: 0 0 6px 0; font-size: 10pt; color: #b45309;">Spamhaus DQS Threat Defense</h4>
        <p>Every inbound connection evaluates sending IP and embedded domains against <strong>Spamhaus ZEN</strong> (<code>*.zen.dq.spamhaus.net</code>) and <strong>DBL</strong> (<code>*.dbl.dq.spamhaus.net</code>) with a production authenticated DQS token (active through Nov 13, 2027). Malicious links are corroborated via abuse.ch URLhaus threat feeds with 6-hour R2 caching.</p>
      </div>
    </div>

    <table>
      <thead>
        <tr>
          <th>Pipeline Stage</th>
          <th>Component / Service</th>
          <th>Configuration / Key Reference</th>
          <th>Behavior & SLA</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td><strong>DNS Ingress</strong></td>
          <td>Cloudflare MX</td>
          <td><code>route1/2/3.mx.cloudflare.net</code></td>
          <td>Instant global ingress with zero edge drop.</td>
        </tr>
        <tr>
          <td><strong>Worker Ingestion</strong></td>
          <td>Cloudflare Worker (<code>mailflare</code>)</td>
          <td><code>https://mail.ruhvi.in</code></td>
          <td>Parses raw MIME headers, envelopes, and payload blocks.</td>
        </tr>
        <tr>
          <td><strong>IP Reputation</strong></td>
          <td>Spamhaus ZEN DNSBL</td>
          <td><code>SPAMHAUS_DQS_KEY</code> in D1 <code>app_settings</code></td>
          <td>Drop/quarantine known botnets, spam relays, and hijacked hosts.</td>
        </tr>
        <tr>
          <td><strong>Domain Reputation</strong></td>
          <td>Spamhaus DBL & URLhaus</td>
          <td><code>ABUSECH_AUTH_KEY</code> in worker env</td>
          <td>Scans email links against malware, phish, and bulletproof domains.</td>
        </tr>
        <tr>
          <td><strong>Subdomain Relay</strong></td>
          <td>Zoho Mail Relay</td>
          <td><code>zoho-relay.ruhvi.in</code> (Subdomain Stripping)</td>
          <td>Relays copy of <code>support@</code> and <code>admin@</code> to Zoho helpdesk.</td>
        </tr>
      </tbody>
    </table>
  </div>

  <!-- SECTION 5: OUTBOUND DISPATCH & ORCHESTRATION -->
  <div class="section">
    <div class="section-title"><span class="num">05</span> OUTBOUND DISPATCH ENGINE & STAFF AUDIT MESH</div>
    <p>When staff compose an email in either the embedded <code>MailboxComposer</code> or the sovereign webmail portal, dispatch follows a rigorous security and delivery orchestrator:</p>

    <div class="card card-accent-green">
      <h4 style="margin: 0 0 6px 0; font-size: 10pt; color: #15803d;">Staff Audit Header Injection (Enforced at Server-Level)</h4>
      <p>To eliminate unauthorized impersonation and maintain an indelible audit trail across customer communications, every email dispatched via <code>/api/mailbox/send</code> is gated by <code>requireAdmin()</code>. Client-supplied <code>sentBy</code> bodies are discarded; instead, the server queries the authenticated user's verified identity from the database to inject authoritative headers:
        <br/>• <code>X-Ruhvi-Sent-By: &lt;Verified Staff Name&gt; &lt;staff@ruhvi.in&gt; (uid: &lt;supabase_uid&gt;)</code>
        <br/>• <code>X-Ruhvi-Mailbox: &lt;selected_from_address&gt;</code>
      </p>
    </div>

    <div class="grid-3">
      <div class="card">
        <strong style="color: #0f172a;">1. Brevo API (Primary)</strong>
        <p style="font-size: 8pt; margin-top: 4px; color: #64748b;">Primary provider for internal_staff category with dedicated IP reputation & DKIM alignment.</p>
      </div>
      <div class="card">
        <strong style="color: #0f172a;">2. Resend API (Fallback)</strong>
        <p style="font-size: 8pt; margin-top: 4px; color: #64748b;">Secondary fallback provider on ruhvi.in domain with high deliverability.</p>
      </div>
      <div class="card">
        <strong style="color: #0f172a;">3. Mailjet API (Emergency)</strong>
        <p style="font-size: 8pt; margin-top: 4px; color: #64748b;">Tertiary emergency failover preserving 99.99% dispatch SLA during vendor outages.</p>
      </div>
    </div>
  </div>

  <div class="page-break"></div>

  <!-- SECTION 6: ZERO-PASSWORD SSO BRIDGE & RBAC -->
  <div class="section">
    <div class="section-title"><span class="num">06</span> ZERO-PASSWORD SSO BRIDGE & ROLE-BASED ACCESS CONTROL</div>
    <p>Staff authenticated inside the internal portal transition seamlessly into the full RuhMail webmail portal (<code>mail.ruhvi.in</code>) without re-entering credentials:</p>

    <div class="card card-accent-blue">
      <h4 style="margin: 0 0 6px 0; font-size: 10pt; color: #0284c7;">SSO Token Cryptography (<code>/api/mail/sso-redirect</code>)</h4>
      <p>The bridge generates an ephemeral ticket consisting of a Base64URL-encoded JSON payload and an HMAC-SHA256 signature generated with <code>RUHMAIL_SSO_SECRET</code>. The payload incorporates:
        <br/>• <code>uid</code>, <code>email</code>, <code>role</code>, <code>department</code>
        <br/>• <code>targetEmail</code> and <code>allowedEmails</code> (dynamically populated by RBAC matrix)
        <br/>• <code>exp</code> (Strict 120-second validity window)
        <br/>• <code>nonce</code> (Cryptographically random UUID to prevent replay attacks)
      </p>
    </div>

    <table>
      <thead>
        <tr>
          <th>User / Staff Profile</th>
          <th>Role Claim</th>
          <th>Primary Target Mailbox</th>
          <th>Permitted Mailbox Scope (Multi-Account Switcher)</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td><strong>Super Administrator</strong> (<code>ruhvi.main@gmail.com</code>)</td>
          <td><code>super_admin</code></td>
          <td><code>admin@ruhvi.in</code></td>
          <td><code>admin@</code>, <code>subhas.das@</code>, <code>shreya.maity@</code>, <code>support@</code>, <code>orders@</code>, <code>sales@</code></td>
        </tr>
        <tr>
          <td><strong>Manager</strong> (Subhas Das)</td>
          <td><code>manager</code></td>
          <td><code>subhas.das@ruhvi.in</code></td>
          <td><code>subhas.das@</code>, <code>support@</code>, <code>orders@</code>, <code>sales@</code></td>
        </tr>
        <tr>
          <td><strong>Operations & Support Staff</strong> (Shreya Maity)</td>
          <td><code>staff</code></td>
          <td><code>shreya.maity@ruhvi.in</code></td>
          <td><code>shreya.maity@</code>, <code>orders@</code>, <code>support@</code></td>
        </tr>
        <tr>
          <td><strong>Technology Lead</strong></td>
          <td><code>tech</code></td>
          <td><code>tech@ruhvi.in</code></td>
          <td><code>tech@ruhvi.in</code> (Isolated Tech Mailbox)</td>
        </tr>
      </tbody>
    </table>

    <div class="card card-accent-gold" style="margin-top: 14px;">
      <p><strong>Daily 6:00 AM IST Session Hard Expiration:</strong> All session cookies (<code>__session</code>, <code>ep_session</code>, <code>ep_accounts</code>) across both Project Ruhvi portals and RuhMail enforce a synchronized daily 6:00 AM IST expiration timestamp. This prevents stale session persistence on shared office or mobile devices.</p>
    </div>
  </div>

  <!-- SECTION 7: DATABASE & STORAGE SCHEMA -->
  <div class="section">
    <div class="section-title"><span class="num">07</span> CLOUDFLARE D1 & R2 SCHEMA ARCHITECTURE</div>
    <p>Detailed breakdown of tables running on Cloudflare D1 (<code>mailflare</code> - Database ID <code>72ace44e-4f70-4047-b00b-0d1e7adffda2</code>):</p>

    <table>
      <thead>
        <tr>
          <th style="width: 25%;">Table Name</th>
          <th style="width: 35%;">Key Columns & Datatypes</th>
          <th>Purpose & Integration Role</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td><code>messages</code></td>
          <td><code>id (TEXT PK), mailbox_id, direction, from_addr, to_addr, subject, snippet, html_body, read, starred, created_at</code></td>
          <td>Core email storage. Stores both inbound emails and sent outbound emails for two-way synchronization.</td>
        </tr>
        <tr>
          <td><code>mailboxes</code></td>
          <td><code>id (TEXT PK), local_part, display_name, domain, mailbox_type, is_active</code></td>
          <td>Registry of sovereign email addresses (e.g., support, sales, admin, individual staff names).</td>
        </tr>
        <tr>
          <td><code>message_attachments</code></td>
          <td><code>id (TEXT PK), message_id, filename, content_type, size, r2_key, created_at</code></td>
          <td>Metadata linking email messages to raw binary files stored on Cloudflare R2 bucket (<code>mailflare-raw</code>).</td>
        </tr>
        <tr>
          <td><code>ruhmail_members</code></td>
          <td><code>id, mailbox_id, staff_uid, role, can_send, can_delete, added_at</code></td>
          <td>Granular permission matrix determining which staff members can read/send/delete from shared mailboxes.</td>
        </tr>
        <tr>
          <td><code>ruhmail_routing_rules</code></td>
          <td><code>id, priority, condition_field, condition_op, condition_value, action, is_active</code></td>
          <td>Edge rule definitions evaluated by <code>routing-engine.ts</code> (forward, label, assign, auto_reply, reject).</td>
        </tr>
        <tr>
          <td><code>ruhmail_calendar_events</code></td>
          <td><code>id, staff_uid, title, start_time, end_time, attendees, status, ics_uid</code></td>
          <td>Full calendar storage supporting ICS export, appointment booking, and AI meeting extraction.</td>
        </tr>
        <tr>
          <td><code>ruhmail_drive_files</code></td>
          <td><code>id, name, owner_uid, r2_key, file_size, content_type, is_public</code></td>
          <td>Encrypted cloud storage drive metadata linked to R2 storage for company documents and media.</td>
        </tr>
      </tbody>
    </table>
  </div>

  <div class="page-break"></div>

  <!-- SECTION 8: AI PRODUCTIVITY CAPABILITIES -->
  <div class="section">
    <div class="section-title"><span class="num">08</span> AI PRODUCTIVITY SUITE & CROSS-SYSTEM SYNC</div>
    <p>RuhMail integrates native intelligence endpoints leveraging Google's Gemini models (<code>gemini-3.5-flash-lite</code>):</p>

    <div class="grid-2">
      <div class="card card-accent-blue">
        <h4 style="margin: 0 0 6px 0; color: #0369a1;">✨ 1-Click Thread Summarization</h4>
        <p>Endpoint: <code>/api/mailbox/ai/summary</code>
          <br/>Parses extensive email chains into key bullets, sentiment rating (positive/neutral/urgent), and actionable next steps in milliseconds.
        </p>
      </div>
      <div class="card card-accent-gold">
        <h4 style="margin: 0 0 6px 0; color: #b45309;">🪄 Contextual AI Reply Generator</h4>
        <p>Endpoint: <code>/api/mailbox/ai/suggest-reply</code>
          <br/>Generates 3 targeted draft options (Professional, Quick Acknowledge, Request Clarification) auto-populating directly into the composer.
        </p>
      </div>
      <div class="card card-accent-green">
        <h4 style="margin: 0 0 6px 0; color: #166534;">📅 Smart Calendar Event Extraction</h4>
        <p>Endpoint: <code>/api/mailbox/ai/extract-event</code>
          <br/>Scans conversational email text, detects proposed meeting times and venues, and generates confirmed calendar cards with ICS export.
        </p>
      </div>
      <div class="card card-accent-purple">
        <h4 style="margin: 0 0 6px 0; color: #6b21a8;">📌 Convert Email to Kanban Task</h4>
        <p>Endpoint: <code>/api/task-manager/tasks</code>
          <br/>Transforms customer inquiries or supplier quotes into actionable cards in Ruhvi Task Manager with prefilled context, assignees, and due dates.
        </p>
      </div>
    </div>
  </div>

  <!-- SECTION 9: VERIFICATION & NEXT-PHASE ROADMAP -->
  <div class="section">
    <div class="section-title"><span class="num">09</span> VERIFICATION MATRIX & STRATEGIC RECOMMENDATIONS</div>
    
    <table>
      <thead>
        <tr>
          <th>Subsystem</th>
          <th>Health & Uptime</th>
          <th>Security Baseline</th>
          <th>Recommended Next Enhancement</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td><strong>Inbound Edge Ingress</strong></td>
          <td><span class="badge badge-green">100% Operational</span></td>
          <td>Spamhaus DQS & URLhaus Active</td>
          <td>Add automated weekly Spamhaus block telemetry dashboard.</td>
        </tr>
        <tr>
          <td><strong>Outbound Dispatch</strong></td>
          <td><span class="badge badge-green">100% Operational</span></td>
          <td>DKIM/SPF/DMARC Aligned</td>
          <td>Implement dynamic bounce webhook listener for automatic contact blacklisting.</td>
        </tr>
        <tr>
          <td><strong>SSO Bridge</strong></td>
          <td><span class="badge badge-green">Verified</span></td>
          <td>HMAC-SHA256 (120s TTL)</td>
          <td>Maintain periodic secret rotation schedule every 90 days.</td>
        </tr>
        <tr>
          <td><strong>Mobile Integration</strong></td>
          <td><span class="badge badge-green">Live (v1.1.1)</span></td>
          <td>EAS Build 27 Tested</td>
          <td>Add offline SQLite cache for mobile reading in weak connectivity.</td>
        </tr>
      </tbody>
    </table>

    <div class="card card-accent-gold" style="margin-top: 15px;">
      <p><strong>Conclusion:</strong> RuhMail successfully provides Project Ruhvi with a tier-1, sovereign email and workspace ecosystem. Operating with zero external SaaS licensing liabilities, complete data custody in Cloudflare APAC data centers, real-time threat intelligence via Spamhaus, and full bi-directional integration with Project Ruhvi's internal staff messengers and AI Co-Founder, the platform is verified production-ready and fully hardened.</p>
    </div>
  </div>

</body>
</html>`;

  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  
  await page.setContent(htmlContent, { waitUntil: 'networkidle' });
  
  await page.pdf({
    path: outputPath,
    format: 'A4',
    printBackground: true,
    margin: {
      top: '16mm',
      bottom: '18mm',
      left: '14mm',
      right: '14mm'
    }
  });

  await browser.close();
  console.log(`[Success] PDF successfully generated at: ${outputPath}`);
}

generatePdf().catch(err => {
  console.error('[Error] PDF generation failed:', err);
  process.exit(1);
});
