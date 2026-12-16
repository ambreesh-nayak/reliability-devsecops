/* global document, fetch, FormData */
const form = document.querySelector('form');
const result = document.querySelector('#result');
const history = document.querySelector('#history');
const historyStatus = document.querySelector('#history-status');

function summarize(record) {
  const status = record.meetsTarget ? 'Target met' : 'Target missed';
  return status + ' | Remaining failures: ' + record.remaining + ' | Availability: ' + record.availabilityPercent + '%';
}

async function jsonRequest(url, options) {
  const response = await fetch(url, options);
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error ?? 'Request failed');
  return payload;
}

async function loadHistory() {
  try {
    const rows = await jsonRequest('/v1/snapshots');
    history.replaceChildren(...rows.map(({timestamp, input, result: snapshot}) => {
      const item = document.createElement('li');
      item.textContent = new Date(timestamp).toLocaleString() + ' | ' + input.failed + '/' + input.total + ' failed | ' + summarize(snapshot);
      return item;
    }));
    historyStatus.textContent = rows.length ? '' : 'No snapshots saved.';
  } catch (error) {
    historyStatus.textContent = 'Could not load history: ' + error.message;
  }
}

document.querySelector('#refresh').addEventListener('click', loadHistory);
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const save = event.submitter?.value === 'save';
  const input = Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, Number(v)]));
  const buttons = [...form.querySelectorAll('button')];
  buttons.forEach(button => { button.disabled = true; });
  try {
    const payload = await jsonRequest(save ? '/v1/snapshots' : '/v1/budget', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(input),
    });
    result.textContent = summarize(save ? payload.result : payload);
    if (save) await loadHistory();
  } catch (error) {
    result.textContent = 'Could not complete request: ' + error.message;
  } finally {
    buttons.forEach(button => { button.disabled = false; });
  }
});
loadHistory();
