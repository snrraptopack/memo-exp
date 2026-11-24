function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

interface EmailContent {
  subject: string;
  preview: string;
  label: string;
  accent: string;
  title: string;
  body: string;
  action: string;
  expiry: string;
  note: string;
  url: string;
}

function renderEmail({ subject, preview, label, accent, title, body, action, expiry, note, url }: EmailContent) {
  const href = escapeHtml(url);
  return {
    subject,
    text: `TRIAXIS · ${label}\n\n${title}\n\n${body}\n\n${action}: ${url}\n\n${expiry}\n${note}`,
    html: `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;background:#efe9df;color:#25201c;font-family:Arial,sans-serif">
  <div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all">${escapeHtml(preview)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#efe9df">
    <tr><td align="center" style="padding:32px 14px">
      <!--[if mso]><table role="presentation" width="560" align="center" cellpadding="0" cellspacing="0"><tr><td><![endif]-->
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#fffaf2" style="max-width:560px;border:1px solid #d5cabd">
        <tr>
          <td bgcolor="#201b18" style="padding:24px 28px 28px;border-top:4px solid ${accent};color:#fffaf2">
            <p style="margin:0 0 28px;font-family:Arial,sans-serif;font-size:16px;line-height:1.2;font-weight:bold;letter-spacing:2px"><span aria-hidden="true" style="padding-right:8px;color:${accent};font-size:23px;vertical-align:middle">✱</span>TRIAXIS</p>
            <p style="margin:0 0 8px;color:${accent};font-family:Courier New,monospace;font-size:12px;line-height:1.4;font-weight:bold;letter-spacing:1.4px;text-transform:uppercase">${escapeHtml(label)}</p>
            <h1 style="margin:0;font-family:Arial,sans-serif;font-size:36px;line-height:1.1;font-weight:normal;letter-spacing:-1.4px">${escapeHtml(title)}</h1>
          </td>
        </tr>
        <tr>
          <td style="padding:26px 28px 24px">
            <p style="margin:0 0 22px;color:#413831;font-size:16px;line-height:1.6">${escapeHtml(body)}</p>
            <table role="presentation" cellspacing="0" cellpadding="0">
              <tr><td bgcolor="#a8271c" style="border-radius:28px;mso-padding-alt:14px 22px">
                <a href="${href}" style="display:inline-block;padding:14px 22px;color:#ffffff;font-size:15px;line-height:1.2;font-weight:bold;text-decoration:none;mso-padding-alt:0">${escapeHtml(action)} <span aria-hidden="true" style="padding-left:4px">&rarr;</span></a>
              </td></tr>
            </table>
            <p style="margin:16px 0 0;color:#5d5148;font-size:13px;line-height:1.5">${escapeHtml(expiry)} <a href="${href}" style="color:#90261c;text-decoration:underline">Open the link directly</a>.</p>
          </td>
        </tr>
        <tr><td bgcolor="#f6efe5" style="padding:16px 28px;border-top:1px solid #e2d8cb;color:#5d5148;font-size:13px;line-height:1.5">
          ${escapeHtml(note)}
        </td></tr>
      </table>
      <!--[if mso]></td></tr></table><![endif]-->
    </td></tr>
  </table>
</body>
</html>`,
  };
}

export function analystInvitationEmail(url: string) {
  return renderEmail({
    subject: 'You’re invited to the Triaxis Desk',
    preview: 'Accept your invitation to draft and publish signals on Triaxis.',
    label: 'Analyst invitation',
    accent: '#b4a6f5',
    title: 'Join the analyst desk',
    body: 'You’ve been invited to join Triaxis as an analyst. At the Desk, you can save drafts and publish signals for members.',
    action: 'Accept invitation',
    expiry: 'This invitation expires in 72 hours.',
    note: 'Sign in or create an account with the address that received this invitation.',
    url,
  });
}

export function verificationEmail(url: string) {
  return renderEmail({
    subject: 'Verify your Triaxis email address',
    preview: 'Confirm this address to finish setting up your Triaxis account.',
    label: 'New account',
    accent: '#f0a28a',
    title: 'Finish setting up your account',
    body: 'Confirm your email address, then sign in to Triaxis.',
    action: 'Verify email address',
    expiry: 'This verification link expires in one hour.',
    note: 'If you didn’t request this email, you can ignore it.',
    url,
  });
}

export function passwordResetEmail(url: string) {
  return renderEmail({
    subject: 'Reset your Triaxis password',
    preview: 'Use your one-time reset link to regain access to Triaxis.',
    label: 'Account recovery',
    accent: '#edc278',
    title: 'Choose a new password',
    body: 'We received a request to reset your Triaxis password. Use the link below to choose a new one and sign back in.',
    action: 'Set a new password',
    expiry: 'This single-use link expires in one hour.',
    note: 'If you didn’t request a reset, you can ignore this email. Your current password still works.',
    url,
  });
}
