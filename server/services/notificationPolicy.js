// Should a reminder also be emailed to this user?
// Unverified addresses never receive reminder emails (stops someone enrolling another person's
// address). Legacy users created before verification existed have no `emailVerified` field and
// count as verified, so they keep their emails.
// Should a fired reminder also go out as a Web Push? On unless the user switched push off.
exports.shouldPush = (user) => user.settings?.notifications?.push !== false;

exports.shouldEmail = (user, reminder) => {
  if (user.emailVerified === false) return false;
  return reminder.notificationMethod === 'email' || Boolean(user.settings?.notifications?.email);
};
