import assert from 'node:assert/strict';

export async function checkRejectedCaptures(move, input) {
  const files = input.files.filter(file => ['page.json', 'page-access-groups.json', 'components.json', 'component-groups.json'].includes(file.name));
  const groupFile = files.find(file => file.name === 'component-groups.json');
  const groups = JSON.parse(groupFile.text);
  groups[1].components.push(groups[0].components[0]);
  const conflict = await move.preview({ source: 'statuspage', files: files.map(file => file === groupFile ? { ...file, text: JSON.stringify(groups) } : file) });
  assert.ok(conflict.status >= 400 && conflict.status < 500, 'contradictory group memberships refuse the plan');
  const uptime = input.files.find(file => file.name.startsWith('uptime-'));
  const wrongComponent = await move.preview({ source: 'statuspage', files: [...files, { name: 'uptime-missing.json', text: uptime.text }] });
  assert.ok(wrongComponent.status >= 400 && wrongComponent.status < 500, 'an uptime response for an absent component refuses the plan');
}
