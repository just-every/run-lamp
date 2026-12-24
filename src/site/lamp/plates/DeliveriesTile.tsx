import { Plate } from './Plate';
import { DELIVERIES } from './sample';
import './deliveries-tile.css';

const LABEL = 'Drawing of the delivery log with two emails, each accepted by SendGrid. It never says whether anyone read them.';

// T4: the operator's delivery log, its email rows: what the transport reported, never whether anyone read it.
export function DeliveriesTile() {
  return <Plate label={LABEL} className="lamp-tile lamp-deliveries">
    <div className="lamp-deliveries__heading">
      <span className="lamp-plate__title lamp-plate__title--tile">Delivery log</span>
      <u className="lamp-plate__link">Export CSV</u>
    </div>
    <p className="lamp-plate__small lamp-deliveries__lede">See what happened to your updates.</p>
    <table className="lamp-deliveries__table">
      <thead><tr><th>Destination</th><th>Channel</th><th>Outcome</th></tr></thead>
      <tbody>{DELIVERIES.map(([destination, channel, outcome]) => <tr key={destination}><td>{destination}</td><td>{channel}</td><td>{outcome}</td></tr>)}</tbody>
    </table>
  </Plate>;
}
