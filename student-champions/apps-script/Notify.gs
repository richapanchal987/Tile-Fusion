/** Email notifications. A failed email never stops the action that caused it; it is written to the activity log instead. */

/** Who hears about a submission: the trainee's TL, or their mentors when no TL is set yet. */
function submitRecipients_(tr) {
  return (tr.tl ? [tr.tl] : (tr.assessors || [])).filter(Boolean);
}

/**
 * Tells the TL that a trainee has submitted a task for review. The email names the trainee and the task and links to the app;
 * it never contains what the trainee wrote.
 */
function notifySubmitted_(me, tr, task, p) {
  if (PROGRAMME.app.notifyOnSubmit === false) return '';
  const to = submitRecipients_(tr);
  if (!to.length) return '';
  try {
    const again = (p.failed || 0) > 0, url = String(ScriptApp.getService().getUrl() || '');
    const what = task.id + ' ' + task.name + ' (' + PROGRAMME.words.cycle + ' ' + task.cycle + ')';
    MailApp.sendEmail({
      to: to.join(','), name: CONFIG.APP_NAME, noReply: true,
      subject: '[' + CONFIG.APP_NAME + '] ' + tr.name + (again ? ' resubmitted ' : ' submitted ') + task.id + ' ' + task.name + ' for review',
      body: 'Hello,\n\n' + tr.name + ' has submitted ' + what + ' for review' + (again ? ' again, after feedback' : '') + '.\n\n' +
        'Open the app and go to Reviews to read it and score it:\n' + (url || '(the link to the app)') + '\n\n' +
        'This message does not include what the ' + PROGRAMME.words.trainee + ' wrote.\n\n' + CONFIG.ORG_NAME
    });
    return 'emailed ' + to.join(', ');
  } catch (e) {
    logAction_(me, 'Email not sent', tr.email, task.id, String((e && e.message) || e).slice(0, 300));
    return 'email failed';
  }
}

/**
 * Run this once from the editor (it is not part of the app). It asks Google for permission to send email and sends a test message
 * to the person who runs it, so you can see what a notification looks like.
 */
function testEmailNotification() {
  const to = norm_(Session.getActiveUser().getEmail() || Session.getEffectiveUser().getEmail());
  MailApp.sendEmail({ to: to, name: CONFIG.APP_NAME, noReply: true, subject: '[' + CONFIG.APP_NAME + '] Test notification',
    body: 'This is a test. When a trainee submits a task, the TL receives an email like this one, with the trainee\'s name, the task and a link to the app.' });
  Logger.log('Test email sent to ' + to);
}
