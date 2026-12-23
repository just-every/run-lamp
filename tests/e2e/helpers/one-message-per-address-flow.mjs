import assert from "node:assert/strict";
import { openIncidentFollowFixture } from "./incident-follow-fixture.mjs";
import { submitPublicSubscription } from "./public-subscribe-request.mjs";

/** SUB-022: the same address subscribes to the page and follows the incident. Every event reaches it once. */
export async function oneMessagePerAddressFlow() {
  const fixture = await openIncidentFollowFixture();
  const { api, post, raw, db, origin, subscribe, create, publish, messagesFor, list } = fixture;
  try {
    const component = await fixture.createComponent("Synthetic Lamp twice-followed API");
    const elsewhere = await fixture.createComponent("Synthetic Lamp other API");
    const incident = await create(component, "Synthetic Lamp twice-followed incident");
    await publish(incident, "Synthetic Lamp first update.");
    const both = "synthetic-lamp-both@example.test";
    const followsOnly = "synthetic-lamp-follows@example.test";
    const otherPart = "synthetic-lamp-other-part@example.test";
    for (const email of [both, followsOnly, otherPart]) {
      assert.equal((await subscribe(incident.id, { email })).status, 202);
      assert.equal((await raw(messagesFor(email)[0].text.match(/https?:\/\/\S+\/confirm-subscription\/\S+/)[0])).status, 200);
    }
    // The page's own form. One address gets one confirmation a day, so the second subscription is confirmed directly.
    for (const [email, componentId] of [[both, component.id], [otherPart, elsewhere.id]]) {
      const joined = await submitPublicSubscription(raw, `${origin}/subscribe`, { method: "POST", headers: { Origin: origin, Accept: "text/html", "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ email, componentId }).toString() });
      assert.equal(joined.status, 202, await joined.text());
      const page = (await list()).find(row => row.destination === email && !row.incident);
      await db.prepare("UPDATE subscribers SET state='active' WHERE id=?").bind(page.id).run();
    }
    const copies = email => messagesFor(email).length;
    const received = async (work, expected, why) => {
      const before = [both, followsOnly, otherPart].map(copies);
      await work();
      assert.deepEqual([both, followsOnly, otherPart].map((email, index) => copies(email) - before[index]), expected, why);
    };
    await received(() => publish(incident, "Synthetic Lamp second update.", "Identified", ["email"]), [1, 1, 1],
      "an update reaches the page's subscriber who also follows the incident once, and every other follower");
    await received(() => publish(incident, "Synthetic Lamp quiet update.", "Monitoring", []), [1, 1, 1],
      "an update that the page does not send still reaches the followers");
    const page = (await list()).find(row => row.destination === both && !row.incident);
    assert.equal((await api(`/api/app/subscribers/${page.id}`, { method: "DELETE" })).status, 204);
    await received(() => publish(incident, "Synthetic Lamp resolved.", "Resolved", ["email"]), [1, 1, 1],
      "leaving the page keeps the incident's updates");
  } finally { await fixture.close(); }
}
