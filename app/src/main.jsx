import '@fontsource/andika/400.css';
import '@fontsource/andika/700.css';
import '@fontsource/young-serif/400.css';
import '@fontsource-variable/shantell-sans';
import { render } from 'preact';
import network from '../../networks/testnet.json';
import { App } from './App.jsx';
import './style.css';

render(<App network={network} />, document.getElementById('app'));
