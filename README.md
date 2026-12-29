# JETSTREAM

An open-world 3D jet flight simulator for the browser, built for Xbox (Microsoft Edge) and desktop.
Plain HTML, CSS and JavaScript with Three.js r170 (included). No build step and no external requests.

## Put it online
Upload these files to any static web host that serves over HTTPS.
- **Netlify:** drag the folder onto https://app.netlify.com/drop
- **GitHub Pages:** push the files to a repository, then Settings > Pages > deploy from the branch root

Then type the address into Microsoft Edge on your Xbox.

## Run on a computer
    python -m http.server 8000      (inside this folder)
and open http://localhost:8000. Opening index.html straight from disk does not work.

## Xbox tips
- Press any button once so Edge exposes the controller to the page.
- If an on-screen pointer moves instead of the aircraft, hold the Menu button to switch Edge to game controls,
  or use Edge's full-screen option.
- If the frame rate is low: Graphics Settings > Preset > Low.

## Maps
Choose **Map** on the main menu:
- **Original World** is the endless generated world, with the challenges and rings.
- **New York City** is a 1:1 layout of the five boroughs and their surroundings, with JFK, LaGuardia and Newark.

New York adds water reflections, sun shafts, searchlights and colour grades (Graphics Settings).
Borough coastlines are from the NYC Department of City Planning (simplified, via github.com/dwillis/nyc-maps).
New Jersey, Westchester and Nassau coastlines, hills, parks, bridges and landmarks are approximate.
Ordinary buildings are generated, not copies of real ones.

## Flying
Take off: hold RT, and at about 150 knots (fighters) pull the left stick back. Press X to raise the gear.
Land: gear down, slow to roughly 1.35x takeoff speed, follow the PAPI lights (two white, two red), touch down gently.
The full control list is under Settings > Controller & keyboard guide.

## Files
All files sit together at the top level. Upload every one of them.
