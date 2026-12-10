import {esc} from './ui.js';

export function hasPreviewProviderAccess(state) {
  return Boolean(state?.organizations?.length || state?.billing_enabled === true);
}

export async function previewProviderWorkflow(client,action,payload={}) {
  const {data,error} = await client.rpc('bm_preview_offer_workflow',{action,payload});
  if (error) {
    if (['22023','42501','40001'].includes(error.code)) throw Error(error.message);
    throw Error('Der Vorgang konnte nicht abgeschlossen werden. Bitte aktualisiere die Seite und versuche es erneut.');
  }
  return data;
}

export function previewProviderRequest(applicant) {
  if (!applicant) return '';
  const status = {active:'Freigegeben',pending:'In Prüfung',blocked:'Abgelehnt'}[applicant.status];
  return `<p>Anbieterantrag: <strong>${esc(applicant.display_name)}</strong> · ${status||'Status offen'}</p>
    ${applicant.reason ? '<p>'+esc(applicant.reason)+'</p>' : ''}`;
}
