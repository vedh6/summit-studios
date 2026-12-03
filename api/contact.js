// Sends the site's two forms (the enquiry scroll and the free website review) through Zoho Mail.
// It replaced FormSubmit: no activation emails, and an enquiry lands in a second or two.
//
// Set in Vercel, Project > Settings > Environment Variables, then redeploy:
//   SMTP_PASS   a Zoho app password for SMTP_USER (required; without it the form says it is not connected)
//   SMTP_USER   the Zoho mailbox that sends, default vedh.shetty@summitxstudio.com
//   MAIL_TO     where enquiries go, default vedh.shetty@summitxstudio.com
//   MAIL_CC     who gets a copy, default mishal@summitxstudio.com (set it to "none" for no copy)
//   SMTP_HOST   default smtppro.zoho.in (Zoho India, paid plan; the free-plan server smtp.zoho.in is tried automatically)
//
// Recipients are fixed here and never read from the form, so nobody can use this to mail anyone else.
// The only mail a visitor can make it send to an outside address is the short "we have your message"
// reply, which carries none of their text apart from a plain first name, so it is useless for spam.
const nodemailer = require('nodemailer');

const env = (k, d) => String(process.env[k] || d).trim();
const USER = env('SMTP_USER', 'vedh.shetty@summitxstudio.com');
const TO = env('MAIL_TO', 'vedh.shetty@summitxstudio.com');
const CC = env('MAIL_CC', 'mishal@summitxstudio.com');
const HOST = env('SMTP_HOST', 'smtppro.zoho.in');
// Zoho sends free and paid accounts through different servers and answers the wrong one with
// "554 5.7.8 Access Restricted". If that happens, try the other server, so a change of plan never breaks the form.
const HOSTS = [...new Set([HOST, /^smtppro\./.test(HOST) ? HOST.replace(/^smtppro\./, 'smtp.') : HOST.replace(/^smtp\./, 'smtppro.')])];
const restricted = err => /5\.7\.8|access restricted/i.test(String(err && err.message));
const DRY = !!process.env.MAIL_DRY_RUN;   // local testing: build the emails, send nothing

const FORMS = {
  enquiry: {
    subject: 'New enquiry from summitxstudio.com',
    ack: 'Thanks, we have your message',
    line: 'Thank you for getting in touch with Summit Studios. Your message has reached us, and one of us will reply within one working day.',
  },
  review: {
    subject: 'Free website review request',
    ack: 'Thanks, your website review is on its way',
    line: 'Thank you for asking Summit Studios for a website review. We will look over your site and send our notes to this address within two working days.',
  },
};
const LABELS = { name: 'Name', business: 'Business', email: 'Email', website: 'Website', url: 'Website',
  business_type: 'Kind of business', help: 'Wants help with', message: 'Message' };
const ORIGINS = /^https:\/\/((www\.)?summitxstudio\.com|summit-studios[a-z0-9-]*\.vercel\.app)$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const EMAIL = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[a-z]{2,}$/i;
const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

module.exports = async (req, res) => {
  const wantsJson = /json/.test(req.headers.accept || '');
  const done = (code, ok, message = '') => {
    if (wantsJson) return res.status(code).json({ success: ok, message });
    // the page posted without JavaScript: answer with a plain page and a way back
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.status(code).send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>${ok ? 'Sent' : 'Not sent'} | Summit Studios</title><p>${ok ? 'Thanks, your message has been sent. We reply within one working day.' : esc(message)}</p>
<p><a href="/">Back to Summit Studios</a></p>`);
  };

  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return done(405, false, 'This address only accepts the site forms.'); }
  if (!ORIGINS.test(req.headers.origin || '')) return done(403, false, 'This form only accepts messages sent from summitxstudio.com.');

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const form = FORMS[body.form] ? body.form : 'enquiry';
  // Bots: the hidden field is filled, or the form went in faster than a person can type. Pretend it worked.
  if (body._honey || (body._t && Number(body._t) < 2500)) return done(200, true);

  const fields = [];
  let size = 0;
  for (const [k, raw] of Object.entries(body)) {
    if (k.startsWith('_') || k === 'form') continue;
    const v = (Array.isArray(raw) ? raw.join(', ') : String(raw == null ? '' : raw)).trim();
    if (!v) continue;
    size += v.length;
    fields.push([LABELS[k] || k, v.slice(0, 5000)]);
  }
  if (fields.length > 30 || size > 20000) return done(413, false, 'That message is too long for the form. Please email us instead.');
  const email = String(body.email || '').trim();
  if (!EMAIL.test(email)) return done(400, false, 'Please check your email address and try again.');
  if (!process.env.SMTP_PASS && !DRY) return done(503, false, 'The form is not connected yet. Please email us instead.');

  const name = String(body.name || '').trim().slice(0, 80);
  const first = /^\p{L}[\p{L} .'-]{0,39}$/u.test(name) ? name.split(/\s+/)[0] : '';
  const text = fields.map(([k, v]) => `${k}\n${v}`).join('\n\n') + '\n';
  const html = `<table cellpadding="8" style="border-collapse:collapse;font:15px/1.5 -apple-system,Segoe UI,Arial,sans-serif;color:#292919">${
    fields.map(([k, v]) => `<tr><th align="left" valign="top" style="border-bottom:1px solid #e4e0d2;white-space:nowrap">${esc(k)}</th><td style="border-bottom:1px solid #e4e0d2">${esc(v).replace(/\n/g, '<br>')}</td></tr>`).join('')}</table>`;

  // one connection for both emails, closed before answering, so nothing is left open between visits
  const connect = host => DRY ? nodemailer.createTransport({ jsonTransport: true })
    : nodemailer.createTransport({ host, port: 465, secure: true, pool: true, maxConnections: 1,
        auth: { user: USER, pass: process.env.SMTP_PASS }, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000 });
  const log = info => { if (DRY) console.log('[dry run] would send', info.message); };
  const enquiry = {
    from: { name: 'Summit Studios website', address: USER }, to: TO, cc: CC && CC !== 'none' ? CC : undefined,
    replyTo: email, subject: FORMS[form].subject + (name ? ` from ${name}` : ''), text, html,
  };
  let mailer;
  for (const [i, host] of HOSTS.entries()) {
    mailer = connect(host);
    try {
      log(await mailer.sendMail(enquiry));
      break;
    } catch (err) {
      mailer.close();
      if (!DRY && restricted(err) && i < HOSTS.length - 1) { console.warn(`contact: ${host} refused this account, trying ${HOSTS[i + 1]}`); continue; }
      console.error('contact: enquiry not sent', err && err.message);
      return done(502, false, 'The message could not be sent just now. Please email us instead.');
    }
  }
  // the enquiry is safe; a failed "we have your message" reply must not turn that into an error
  try {
    log(await mailer.sendMail({
      from: { name: 'Summit Studios', address: USER }, to: email, subject: FORMS[form].ack,
      headers: { 'Auto-Submitted': 'auto-replied' },
      text: `Hello${first ? ' ' + first : ''},\n\n${FORMS[form].line}\n\nIf anything is urgent, reply to this email and it comes straight to us.\n\nSummit Studios\nhttps://www.summitxstudio.com\n`,
    }));
  } catch (err) {
    console.warn('contact: auto-reply not sent', err && err.message);
  }
  mailer.close();
  return done(200, true);
};
