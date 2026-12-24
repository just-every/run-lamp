import { Plate } from './Plate';
import { ALERT_SOURCE } from './sample';
import './alerts-tile.css';

const LABEL = "Drawing of an alert source on Lamp's Alerts screen: Payments monitor, whose signed requests carry their signature in x-lamp-signature and their alert ID at the path $.alert.id.";

// T2: the operator's Alerts screen, its configured source card only: how the monitor signs its alerts, and the path
// whose value keeps one incident per problem.
export function AlertsTile() {
  return <Plate label={LABEL} className="lamp-tile lamp-alerts">
    <span className="lamp-plate__title lamp-plate__title--tile">{ALERT_SOURCE.name}</span>
    <dl className="lamp-alerts__facts">
      {ALERT_SOURCE.fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd className="lamp-plate__mono">{value}</dd></div>)}
    </dl>
  </Plate>;
}
