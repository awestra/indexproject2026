const { createContextClient, createAdminClient } = require('@supabase/server/core');

function publicClient() {
  return createContextClient();
}

function adminClient() {
  return createAdminClient();
}

async function createApplicantUser({ email, password, firstName, lastName }) {
  return adminClient().auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { first_name: firstName, last_name: lastName },
  });
}

async function signIn(email, password) {
  return publicClient().auth.signInWithPassword({ email, password });
}

async function refreshSession(refreshToken) {
  return publicClient().auth.refreshSession({ refresh_token: refreshToken });
}

async function signOut(accessToken, refreshToken) {
  const client = publicClient();
  const { error: sessionError } = await client.auth.setSession({
    access_token: accessToken,
    refresh_token: refreshToken,
  });
  if (sessionError) throw sessionError;
  const { error } = await client.auth.signOut({ scope: 'local' });
  if (error) throw error;
}

async function deleteUser(userId) {
  const { error } = await adminClient().auth.admin.deleteUser(userId);
  if (error) throw error;
}

async function createStaffUser({ email, password, firstName, lastName }) {
  return adminClient().auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { first_name: firstName, last_name: lastName },
  });
}

module.exports = { createApplicantUser, signIn, refreshSession, signOut, deleteUser, createStaffUser };
