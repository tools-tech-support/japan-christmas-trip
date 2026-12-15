/* Map settings for the trip map.
   tomtomKey: a TomTom API key (developer.tomtom.com > Dashboard > Keys) with Map Display and Routing.
   This repo is public, so anyone can read the key: limit it to japan-christmas-trip.vercel.app
   in the TomTom dashboard. With no key the map falls back to OpenFreeMap tiles and OSM routing. */
window.TRIP_MAP_CONFIG = {
  tomtomKey: 'OHcSdS84wK9PRUqqPnrjJULXvMFp5MDl', // "Japan trip map" key, locked to japan-christmas-trip.vercel.app
};
