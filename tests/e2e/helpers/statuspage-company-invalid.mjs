import assert from 'node:assert/strict';

const packedFile = rows => ({ name: 'uptime.json', text: JSON.stringify(rows) });

// Exercise both supported forms in the same completed import. The independent
// inventory and owner/customer assertions still read the original response files.
export function packFirstUptimePeriods(files) {
  const dated = file => /^uptime-[a-z0-9]+-\d{4}-\d\d-\d\d\.json$/.test(file.name);
  return [...files.filter(file => !dated(file)), packedFile(files.filter(dated).map(file => JSON.parse(file.text)))];
}

export async function checkCaptureFormats(move, input) {
  const files = input.files.filter(file => ['page.json', 'page-access-groups.json', 'components.json', 'component-groups.json'].includes(file.name));
  const groupFile = files.find(file => file.name === 'component-groups.json');
  const groups = JSON.parse(groupFile.text);
  groups[1].components.push(groups[0].components[0]);
  const conflict = await move.preview({ source: 'statuspage', files: files.map(file => file === groupFile ? { ...file, text: JSON.stringify(groups) } : file) });
  assert.ok(conflict.status >= 400 && conflict.status < 500, 'contradictory group memberships refuse the plan');
  const uptime = input.files.find(file => file.name.startsWith('uptime-'));
  const sample = JSON.parse(uptime.text);
  const preview = (...extra) => move.preview({ source: 'statuspage', files: [...files, ...extra] });
  const wrongComponent = await preview({ name: 'uptime-missing.json', text: uptime.text });
  assert.ok(wrongComponent.status >= 400 && wrongComponent.status < 500, 'an uptime response for an absent component refuses the plan');

  for (const [invalid, reason] of [
    [[packedFile([{ ...sample, id: 'absent' }])], /component is absent/i],
    [[packedFile([sample, { ...sample, major_outage: sample.major_outage + 1 }])], /duplicate uptime range/i],
    [[uptime, packedFile([sample])], /duplicate uptime range/i],
    [[packedFile([{ ...sample, range_start: '2027-01-01' }])], /uptime at row 1 \(range_end\)/i],
    [[packedFile([{ ...sample, uptime_percentage: 101 }])], /uptime at row 1 \(uptime_percentage\)/i],
    [[packedFile([{ ...sample, warnings: { text: 'wrong shape' } }])], /uptime at row 1 \(warnings\)/i],
    [[{ name: 'uptime.json', text: uptime.text }], /expected an array/i],
  ]) {
    const refused = await preview(...invalid);
    assert.equal(refused.status, 400, refused.body.error);
    assert.match(refused.body.error, reason);
  }
  const components = JSON.parse(files.find(file => file.name === 'components.json').text).filter(row => !row.group);
  const periods = Array.from({ length: 204 }, (_, index) => {
    const component = components[index % components.length];
    const day = new Date(Date.UTC(2026, 8, 1 + Math.floor(index / components.length))).toISOString().slice(0, 10);
    return { ...sample, id: component.id, name: component.name, range_start: day, range_end: day };
  });
  const reviewed = await preview(packedFile(periods), uptime);
  assert.equal(reviewed.status, 200, reviewed.body.error);
  assert.deepEqual(reviewed.body.report.childCounts.uptimeRanges, { read: 205, carried: 205 });
}
