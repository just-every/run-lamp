import { runAction } from '../repository';
import { SectionText } from './SectionText';
import './section.css';
import './statuspage.css';

export function StatuspageSection() {
  return <section id="statuspage" className="lamp-section lamp-statuspage" aria-labelledby="lamp-statuspage-title">
    <SectionText id="lamp-statuspage-title" eyebrow="Coming from Statuspage?" title="See your own history in Lamp." className="lamp-statuspage__text">
      <p className="lamp-section__sentence">Try a snapshot on your computer without an API key. Your public Statuspage stays as it is.</p>
    </SectionText>
    <div className="lamp-statuspage__guide">
      <ol>
        <li><a href={runAction.href}>Run Lamp on your computer</a> and open the private link after <code>RER_OPEN</code> in your terminal.</li>
        <li>Enter your website and choose <strong>Read website</strong>. If it links to your public Statuspage, review the services Lamp finds.</li>
        <li>Tick <strong>Bring its incident history too</strong> and choose <strong>Looks right, open Lamp</strong>. Select <strong>View your page</strong> (under <strong>Menu</strong> on small screens), then <strong>History</strong>.</li>
      </ol>
      <p>Services start <strong>Operational</strong>, shown as <strong>Working</strong> on your page. Lamp copies eligible resolved and postmortem incidents among the newest 50. It leaves out open incidents, maintenance and followers. It sends no notices and doesn’t sync later changes.</p>
      <p>Ready for a full move? Use <a href="/docs/moving-in#statuspage">Settings → Move in</a> in the Lamp you plan to keep.</p>
    </div>
  </section>;
}
