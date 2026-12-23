// What Lamp's own import door answers to each broken file. Nothing is applied.
import { openLamp } from './lamp.mjs';
import { door, savedAnswers } from './setup.mjs';

export async function brokenFiles(folder) {
  const files = await savedAnswers(folder);
  // A fault is named between the resource and the ending: incidents.repeated-row.json stands for incidents.json.
  const whole = files.filter(file => file.name.split('.').length === 2);
  const answers = [];
  const lamp = await openLamp('2026-11-04T09:00:00+01:00');
  try {
    await lamp.signIn();
    for (const file of files.filter(file => !whole.includes(file))) {
      const [resource, , ending] = file.name.split('.');
      const { status, body } = await door(lamp).preview({ source: 'statuspage', files: [...whole, { name: `${resource}.${ending}`, text: file.text }] });
      answers.push({ file: file.name, status, ...(status === 200 ? { read: Object.fromEntries(Object.entries(body.report.counts).filter(([, row]) => row.read).map(([kind, row]) => [kind, { read: row.read, imported: row.imported, merged: row.changed, skipped: row.skipped }])) } : { answer: body }) });
    }
  } finally { await lamp.stop(); }
  return { answers };
}
