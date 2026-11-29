// Local, world-scale Natural Earth imagery through the original renderer's
// globe-port layer specification. It ships no terrain or street-detail key.
export function portalMapOptions() {
  const descriptor = {
    id: 'natural-earth',
    label: 'Natural Earth (regional reference)',
    shortLabel: 'Earth',
    kind: 'natural-earth',
  };
  const source = {
    descriptor,
    imagery: () => ({
      kind: 'xyz',
      url: '/cesium/Assets/Textures/NaturalEarthII/{z}/{x}/{reverseY}.jpg',
      tiling: 'geographic',
      maxLevel: 2,
      tileSize: 256,
      credit: { text: 'Made with Natural Earth', inline: true },
    }),
    terrain: {
      id: 'ellipsoid',
      create: () => ({ spec: { kind: 'ellipsoid' } }),
    },
  };
  return {
    initialMapStack: descriptor.id,
    mapOptions: {
      registry: {
        defaultId: descriptor.id,
        unknownId: descriptor.id,
        state: { hasCesiumIonToken: false },
        sources: [source],
      },
    },
  };
}
