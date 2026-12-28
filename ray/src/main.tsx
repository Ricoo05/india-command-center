import { createRoot } from 'react-dom/client';
import { Workbench } from './Workbench';
import { Recover } from './workbench/Chrome';
import './workbench/tokens.css';
import './workbench.css';
import './workbench/refinements.css';
import './workbench/sources.css';
import './workbench/live-camera.css';
import './workbench/traffic.css';
import './workbench/analyst.css';
createRoot(document.getElementById('root')!).render(<Recover what="Ray"><Workbench /></Recover>);

import './workbench/v2.css';

import './workbench/brief.css';
import './workbench/atlas.css';
import './workbench/tactical-hud.css';
