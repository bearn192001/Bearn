import { param } from '/js/flow-common.js';

export function flowSlug() { return param('slug') || ''; }
export function flowToken(slug = flowSlug()) {
  try { return slug ? sessionStorage.getItem(`bearn_flow_token_${slug}`) : null; }
  catch { return null; }
}
export async function flowRequest(path, payload) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    cache: 'no-store',
    body: JSON.stringify(payload)
  });
  let result = {};
  try { result = await response.json(); } catch {}
  if (!response.ok || result.ok === false) throw new Error(result.message || 'Permintaan gagal.');
  return result;
}

// Every stage is server-checked. Editing the URL cannot skip Go or an unfinished stage.
export async function guardFlowStage(requestedStage, slug = flowSlug()) {
  const token = flowToken(slug);
  const goUrl = `/go.html?slug=${encodeURIComponent(slug)}`;
  if (!slug || !token) {
    location.replace(goUrl);
    return false;
  }
  try {
    const { status } = await flowRequest('/api/flow-status', { token });
    if (!status?.valid) throw new Error('Sesi tidak valid.');
    const completed = [status.tag1 === true, status.tag2 === true, status.tag3 === true];
    const nextStage = completed.findIndex(done => !done) + 1 || 4;
    const allowed = requestedStage === nextStage;
    if (!allowed) {
      const destination = nextStage === 4 ? `/final.html?slug=${encodeURIComponent(slug)}` : `/tag-${nextStage}.html?slug=${encodeURIComponent(slug)}`;
      location.replace(destination);
      return false;
    }
    return true;
  } catch {
    location.replace(goUrl);
    return false;
  }
}
