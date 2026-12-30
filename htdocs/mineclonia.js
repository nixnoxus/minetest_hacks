// mineclonia.js: extension for map.js

// setup node/item labels

Object.assign(node_label_func,
    { '^mcl_beds:bed_':
        (o) => map.addLabelToCluster(o, "bed(s)", "bed", 32)
    , 'mcl_mobspawners:spawner':
        (o) => o.text + ":" + strip_mod_name(o.metadata.Mob)
    , 'mcl_trial_spawners:trialspawner':
        (o) => o.text + ":" + strip_mod_name(o.metadata.mob)
    , 'mcl_maps:buried_treasure_map':
        (o) => {
            if (! o.inventory) return o.text;
            Object.values(o.inventory).forEach((slot) => {
                slot.filter(x => x !== null)
                    .forEach(([name, count, wear, metadata]) => {
                    if (name == o.name &&
                          ( metadata['mcl_maps:explorer_map_x'] == o.x
                         && metadata['mcl_maps:explorer_map_y'] == o.y
                         && metadata['mcl_maps:explorer_map_z'] == o.z
                          )
                        ) {
                        map.addLabelToCluster(o, o.text + ':' + metadata['mcl_maps:explorer_map_id'], o.text, 1);
                    }
                })
            })
        }
    });

Object.entries(
    { 'mcl_core:packed_ice': 16
    , 'mcl_core:diamondblock': 2
    , 'mcl_portals:portal': 16
    , 'mcl_sus_nodes:gravel': 16
    , 'mcl_sus_nodes:sand': 16
    //, 'mcl_trial_spawners:trialspawner': 16
    , 'mcl_vaults:vault': 16
    , 'mcl_ocean:prismarine_dark': 128
    , 'mcl_ocean:sea_lantern': 128
    , 'mcl_portals:end_portal_frame': 5
    , 'mcl_portals:end_portal_frame_eye': 5
    , 'mcl_blackstone:blackstone_gilded': 40
    }).forEach(([n,d]) => { node_label_func[n] = (o) => map.addLabelToCluster(o, o.text, o.text, d) });

// setup tools

const NETHER_MIN = -29067 -5;
const NETHER_SEA = NETHER_MIN + 31 +5;
const NETHER_MAX = NETHER_MIN + 128;
const NETHER_SCALE = 8;
const PORTAL_LINK_DISTANCE =
    { "Overworld": 16 * NETHER_SCALE
    , "Nether": 16
    };

const getLayer = map.getLayer;
map.getLayer = ((y) => {
    const layer = getLayer(y);
    if (y === undefined) y = map.y ?? layer.y ?? layer.from * MAP_BLOCKSIZE;
    if (NETHER_MIN <= y && y <= NETHER_MAX)
        return { ...layer, dimension: "Nether" };
    else
        return { ...layer, dimension: "Overworld" };
});

function get_target_vector(v, target = null) {
    const layer = map.getLayer(v.y);
    if (layer.dimension == "Overworld" && (target || "Nether") == "Nether")
        return map.getVector({ target: "Nether"
            , x: Math.floor(v.x / NETHER_SCALE + .5)
            , z: Math.floor(v.z / NETHER_SCALE + .5)
            , y: NETHER_SEA
            });
    else if (layer.dimension == "Nether" && (target || "Overworld") == "Overworld")
        return map.getVector({ target: "Overworld", x: v.x * NETHER_SCALE, z: v.z * NETHER_SCALE, y: 0 });
    else
        return map.getVector({ target: layer.dimension, x: v.x, z: v.z, y: v.y });
}

function get_target_string(v, target = null) {
    const vector = get_target_vector(v, target);
    return vector.target + " X,Z:" + [ vector.x, vector.z ].join(",");
}

function select_portal_range(v) {
    map.setSelection
        (   { x: v.x - PORTAL_LINK_DISTANCE[map.getLayer(v.y).dimension]
            , z: v.z - PORTAL_LINK_DISTANCE[map.getLayer(v.y).dimension]
            }
        ,   { x: v.x + PORTAL_LINK_DISTANCE[map.getLayer(v.y).dimension]
            , z: v.z + PORTAL_LINK_DISTANCE[map.getLayer(v.y).dimension]
            }
        );
}

const onclick =
    { "2d": map.tools["origin2d"].onclick
    , "3d": map.tools["origin3d"].onclick
    };

[ [ "origin", "Overworld", 40 ]
, [ "originNether", "Nether", 8 ]
].forEach(([ tool_prefix, target, south_up_offset ]) => {
    [ "2d", "3d" ].forEach((xd) =>
        map.addTool(tool_prefix + xd,
            { title: "open " + target + " " + xd + " map"
            , onmove: (v) => get_target_string(v, target)
            , onclick: (v) => onclick[xd](get_target_vector(v, target), south_up_offset)
            }));
});

map.addTool("nether_portal_range",
    { title: "show nether portal range"
    , onclick: (v) => select_portal_range(v)
    });

map.addTool("nether_portal_target_range",
    { title: "show nether portal target range"
    , onmove: (v) => get_target_string(v)
    , onclick: ((v) => {
            //console.log("source v:", v, "layer", map.getLayer(v.y));
            v = get_target_vector(v);
            //console.log("target v:", v, "layer", map.getLayer(v.y));
            map.setViewport(v, force=true);
            select_portal_range(v)
        })
    });
