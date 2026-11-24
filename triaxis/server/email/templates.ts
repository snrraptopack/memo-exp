function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

interface EmailContent {
  subject: string;
  eyebrow: string;
  title: string;
  body: string;
  action: string;
  expiry: string;
  url: string;
}

function renderEmail({ subject, eyebrow, title, body, action, expiry, url }: EmailContent) {
  const href = escapeHtml(url);
  return {
    subject,
    text: `TRIAXIS\n\n${title}\n\n${body}\n\n${action}: ${url}\n\n${expiry}`,
    html: `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;background:#f1ebe1;color:#27211d;font-family:Arial,sans-serif">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="24" style="background:#f1ebe1">
    <tr><td align="center" style="padding:32px 16px">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fffaf2;border:1px solid #d8cbbb;border-radius:12px;overflow:hidden">
        <tr><td style="padding:24px 28px;background:#27211d;color:#fffaf2;font-size:20px;font-weight:bold;letter-spacing:3px">TRIAXIS</td></tr>
        <tr><td style="padding:30px 28px">
          <p style="margin:0 0 10px;color:#a8271c;font-size:12px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase">${escapeHtml(eyebrow)}</p>
          <h1 style="margin:0 0 16px;font-size:31px;line-height:1.15">${escapeHtml(title)}</h1>
          <p style="margin:0 0 24px;font-size:16px;line-height:1.6">${escapeHtml(body)}</p>
          <a href="${href}" style="display:inline-block;padding:14px 22px;border-radius:6px;background:#a8271c;color:#ffffff;font-size:15px;font-weight:bold;text-decoration:none">${escapeHtml(action)}</a>
          <p style="margin:24px 0 8px;font-size:14px;line-height:1.5;color:#605750">${escapeHtml(expiry)}</p>
          <p style="margin:0;font-size:13px;line-height:1.5;color:#605750">You can also copy this link into your browser.<br><span style="overflow-wrap:anywhere;word-break:break-all">${href}</span></p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`,
  };
}

export function analystInvitationEmail(url: string) {
  return renderEmail({
    subject: 'Your Triaxis analyst invitation',
    eyebrow: 'Analyst desk',
    title: 'Join the Triaxis analyst desk',
    body: 'A Triaxis admin invited you to review and publish signals. Use the email address that received this invitation to sign in or create your account.',
    action: 'Accept invitation',
    expiry: 'This invitation expires in 72 hours.',
    url,
  });
}

export function verificationEmail(url: string) {
  return renderEmail({
    subject: 'Verify your Triaxis email address',
    eyebrow: 'Account verification',
    title: 'Confirm your email address',
    body: 'Verify this address to sign in and use Triaxis. If you did not request a Triaxis account or verification link, you can ignore this email.',
    action: 'Verify email address',
    expiry: 'This verification link expires in one hour.',
    url,
  });
}

export function passwordResetEmail(url: string) {
  return renderEmail({
    subject: 'Reset your Triaxis password',
    eyebrow: 'Account security',
    title: 'Choose a new password',
    body: 'Use this link to set a new password for your Triaxis account. If you did not request a reset, you can ignore this email.',
    action: 'Set a new password',
    expiry: 'This single-use link expires in one hour.',
    url,
  });
}
