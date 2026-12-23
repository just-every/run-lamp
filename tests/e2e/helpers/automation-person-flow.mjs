import assert from "node:assert/strict";
import { eventuallyFollowUp } from "./follow-ups-runtime.mjs";

/** A person resolves the incident a rule published. The monitor's later
 * recovery ends the rule's run and leaves the person's words the last ones,
 * whether the incident stayed resolved or the person reopened it. */
export async function automationPersonFlow({ fixture, target, template, saveRule, send, pingdom, incident, publicState, subscriberMail, email, runFor }) {
  const { api, post } = fixture;
  const made = await post("/api/app/intake/sources", { name: "Synthetic Lamp person source", preset: "pingdom", componentId: target.id, credentialKind: "bearer-token" });
  assert.equal(made.status, 201, made.text);
  const source = made.body.source;
  const rule = await saveRule(source, target, { name: "Synthetic Lamp person publication", mode: "claim-and-publish", state: "Degraded performance", templateId: template.id });
  const publish = async (id, draft) => {
    const saved = await api(`/api/app/incidents/${id}/draft`, { method: "PUT", body: JSON.stringify({ affectedAudience: "Synthetic Lamp rule API customers", whatStillWorks: "", details: "", ...draft }) });
    assert.equal(saved.status, 200, saved.text);
    const published = await post(`/api/app/incidents/${id}/publish`, { channels: ["email"], ...(draft.lifecycle === "Resolved" ? { overrideReason: "The engineer checked the service by hand." } : {}) });
    assert.equal(published.status, 200, published.text);
  };
  for (const reopened of [false, true]) {
    const key = `person-${reopened}`;
    let sent = subscriberMail(email).length;
    const heard = async reason => { sent += 1; await eventuallyFollowUp(() => subscriberMail(email).length, count => count === sent, reason); };
    const firing = await send(source, pingdom(key));
    assert.equal(firing.status, 202, JSON.stringify(firing.body));
    await heard("the rule announces the problem");
    const { incidentId } = await runFor(firing.body.incidentId, rule.id);
    await publish(incidentId, { lifecycle: "Resolved", customerImpact: "The engineer restored the API.", nextUpdateAt: null });
    await heard("the person's Resolved reaches the reader");
    if (reopened) {
      await publish(incidentId, { lifecycle: "Investigating", customerImpact: "The engineer sees slow requests again.", componentChanges: [{ componentId: target.id, state: "Partially unavailable" }], nextUpdateAt: new Date(Date.now() + 3_600_000).toISOString() });
      await heard("the person's reopening reaches the reader");
    }
    const before = await incident(incidentId), state = await publicState(target.id);
    assert.equal(state, reopened ? "Partially unavailable" : "Operational");
    assert.equal((await send(source, pingdom(key, true))).status, 202);
    assert.equal((await send(source, pingdom(key, true, { repeatedDelivery: 1 }))).status, 202);
    const after = await incident(incidentId);
    assert.deepEqual(after.updates, before.updates, "the monitor's recovery publishes nothing over a person's words");
    assert.equal(after.lifecycle, before.lifecycle);
    assert.equal(await publicState(target.id), state, "the recovery keeps the state the person published");
    assert.ok((await runFor(firing.body.incidentId, rule.id)).releasedAt, "the rule's run ends, so a later alert opens a new incident");
    assert.equal(after.internalNotes.filter(note => /recovered.*published nothing/.test(note.body)).length, 1, "the private timeline says once why the rule stayed quiet");
    const again = await send(source, pingdom(key, false, { episode: 2 }));
    assert.equal(again.status, 202, JSON.stringify(again.body));
    await heard("the next alert is new news");
    const next = await runFor(again.body.incidentId, rule.id);
    assert.notEqual(next.incidentId, incidentId);
    assert.equal((await send(source, pingdom(key, true, { episode: 2 }))).status, 202);
    await heard("a recovery nobody resolved by hand still publishes the rule's Resolved, and only that");
    assert.equal((await incident(next.incidentId)).lifecycle, "Resolved");
    if (reopened) {
      await publish(incidentId, { lifecycle: "Resolved", customerImpact: "The engineer finished the repair.", nextUpdateAt: null });
      await heard("the person closes the incident they reopened");
      assert.equal(await publicState(target.id), "Operational");
    }
  }
}
