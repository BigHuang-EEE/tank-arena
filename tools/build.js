const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

function build() {
    const bots = Object.fromEntries(['scout', 'orbit', 'rookie', 'viper'].map(n => [n, read('bots/' + n + '.js')]));
    const assets = {
        STYLE: read('src/style.css'),
        ENGINE: read('src/engine.js'),
        BOTS: 'const BUILTINS=' + JSON.stringify(bots).replace(/</g, '\\u003c') + ';',
        EFFECTS: read('src/effects.js'),
        SOUND: read('src/sound.js'),
        UI: read('src/ui.js')
    };
    return read('src/index.html').replace(/\/\* (\w+) \*\//g, (_, key) => assets[key]);
}
if (require.main === module) fs.writeFileSync(path.join(root, 'Tank_Arena.html'), build());
module.exports = { build };
