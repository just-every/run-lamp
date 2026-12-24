import { Plate } from './Plate';
import { ACCENT_COLOUR, HOST } from './sample';
import './settings-tile.css';

const LABEL = 'Drawing of the page settings: your status page at status.example.com, and accent colour #18221b.';

// T5: the operator's page settings: the page's own address, which the deployment sets, and its colour. The accent colour
// is a text field in the product, so no swatch is drawn.
export function SettingsTile() {
  return <Plate label={LABEL} className="lamp-tile lamp-settings">
    <span className="lamp-plate__eyebrow">Your status page</span>
    <span className="lamp-plate__title lamp-plate__title--tile">{HOST}</span>
    <span className="lamp-settings__field"><span className="lamp-settings__label">Accent colour</span><span className="lamp-settings__value">{ACCENT_COLOUR}</span></span>
  </Plate>;
}
