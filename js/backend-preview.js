import {createClient} from '@supabase/supabase-js';

const endpoint = '/.netlify/functions/backend-profile';
const element = id => document.getElementById(id);
const login = element('preview-login');
const profile = element('preview-profile');
const errorBox = element('preview-error');
const connection = element('connection');
const logout = element('preview-logout');
let client;

const authMessage = {
  invalid_credentials: 'E-Mail-Adresse oder Passwort ist nicht korrekt.',
  email_not_confirmed: 'Bestätige zuerst deine E-Mail-Adresse.'
};
const serverMessage = {
  sign_in_required: 'Die Anmeldung ist abgelaufen. Melde dich erneut an.',
  confirmed_account_required: 'Für die Vorschau brauchst du ein bestätigtes Testkonto.',
  profile_unavailable: 'Dieses Testkonto ist derzeit für den Profilzugriff gesperrt.'
};

async function provisionAndRead(session) {
  const response = await fetch(endpoint, {method: 'POST', cache: 'no-store', headers: {
    Authorization: `Bearer ${session.access_token}`
  }});
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw Error(serverMessage[data.code] || 'Das Profil konnte nicht verbunden werden. Versuche es erneut.');
  }
  const {data, error} = await client.from('bm_profiles').select('display_name').maybeSingle();
  if (error || !data) throw Error('Dein Profil ist in Supabase derzeit nicht abrufbar.');
  element('profile-name').textContent = data.display_name;
  element('profile-email').textContent = session.user.email || '';
  login.hidden = true;
  profile.hidden = false;
}

async function loadOffer(offerId) {
  try {
    const {data, error} = await client.from('bm_catalog_offers')
      .select('title,seller_name,display_price').eq('offer_id', offerId).maybeSingle();
    if (error) throw error;
    if (!data) {
      element('catalog-status').textContent = 'Derzeit ist kein Testangebot in Supabase veröffentlicht.';
      return;
    }
    element('offer-title').textContent = data.title;
    element('offer-seller').textContent = data.seller_name;
    element('offer-price').textContent = data.display_price;
    element('catalog-status').textContent = '';
    element('catalog-offer').hidden = false;
  } catch {
    element('catalog-status').textContent = 'Das Testangebot konnte nicht geladen werden.';
  }
}

function showLogin() {
  profile.hidden = true;
  login.hidden = false;
  element('profile-name').textContent = '';
  element('profile-email').textContent = '';
}

async function reconnect(session) {
  if (!session) return showLogin();
  try {
    await provisionAndRead(session);
  } catch (error) {
    showLogin();
    errorBox.textContent = error.message;
  }
}

login.addEventListener('submit', async event => {
  event.preventDefault();
  const button = login.querySelector('button');
  if (button.disabled) return;
  button.disabled = true;
  errorBox.textContent = '';
  const fields = new FormData(login);
  try {
    const {data, error} = await client.auth.signInWithPassword({
      email: String(fields.get('email')).trim(),
      password: String(fields.get('password'))
    });
    if (error || !data?.session) throw Error(authMessage[error?.code] || 'Anmeldung fehlgeschlagen. Versuche es erneut.');
    await provisionAndRead(data.session);
    login.reset();
  } catch (error) {
    showLogin();
    errorBox.textContent = error.message;
  } finally {
    login.elements.namedItem('password').value = '';
    button.disabled = false;
  }
});

logout.addEventListener('click', async () => {
  logout.disabled = true;
  errorBox.textContent = '';
  try {
    const {error} = await client.auth.signOut({scope: 'local'});
    if (error) throw error;
    showLogin();
  } catch {
    errorBox.textContent = 'Abmelden fehlgeschlagen. Versuche es erneut.';
  } finally { logout.disabled = false; }
});

try {
  const response = await fetch(endpoint, {cache: 'no-store'});
  if (!response.ok) throw Error('Diese Seite ist in der Netlify-Testvorschau verfügbar.');
  const {supabaseUrl, publishableKey, offerId} = await response.json();
  client = createClient(supabaseUrl, publishableKey, {auth: {
    flowType: 'pkce', persistSession: true, storage: sessionStorage,
    storageKey: 'buyme-test-account-auth', detectSessionInUrl: false
  }});
  connection.textContent = 'Verbunden mit Supabase · BuyMe Test';
  void loadOffer(offerId);
  const {data, error} = await client.auth.getSession();
  if (error) showLogin();
  else await reconnect(data.session);
  client.auth.onAuthStateChange(event => { if (event === 'SIGNED_OUT' || event === 'USER_DELETED') showLogin(); });
} catch (error) {
  connection.textContent = error.message;
  element('catalog-status').textContent = 'Die Testdatenbank ist über diese Seite derzeit nicht erreichbar.';
}
