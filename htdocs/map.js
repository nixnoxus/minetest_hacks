var api_url = "http://127.0.0.1:8080";
var map_inspect_url = "http://127.0.0.1:8081";
var ix_size = 256;
var iy_size = 256;
var iy_offset = 0; //1;
var MAP_BLOCKSIZE = 16;

var node_min_zoom =
    { 'mapserver:label': 1/32
    };

var node_label_func =
    { 'mapserver:label': (o) => map.addLabelToGroup(o, o.text + ":" + o.metadata.text, o.text)
    };

var zoom_args =
    { 1:9   // 256/1 blocks
    , 2:10  // 256/2 blocks
    , 4:11
    , 8:12
    , 0.5: 8
    , 0.25: 7
    , 0.125: 6
    , 0.0625: 5
    , 0.03125: 4
    };

var sel =
    { start: null
    , end: null
    };

const default_layer = { id: 0, name: "Ground", dimension: "default", y: null };

var map =
    { zoom: 1
    , grid: 0
    , tool: 'move'
    , center: { x:-620, z:0 }
    , offset: { x:null, z:null }
    , size: { x:null, z:null }
    , layers: [ { ...default_layer } ]
    , layer: { ...default_layer }
    , labels:
        [ { x:0, y:0, z:0, text: "spawn", type: "group", name: "POI" }
        ]
    , label_groups: []
    , tools: {}
    , cb_draw_map_fin: null
    , addLabel: ((label, min_zoom = undefined) => {
            map.labels.push(label);
            const group = map.label_groups.find(g => g.name === label.name);
            if (group) {
                group.count ++;
                if (group.min_zoom != min_zoom)
                    throw "oops: different min_zoom in group: " + group.name;
            } else {
                map.label_groups.push({ name:label.name, count:1, min_zoom: min_zoom });
            }
        })
    , addLabelToGroup: ((v, text, group_name = "POI") => {
            map.addLabel({ x:v.x, y:v.y, z:v.z, text:text, type:"group", name:group_name }
                , min_zoom = v.min_zoom
                );
        })
    , addLabelsPoi: ((rows) => {
            rows.forEach(([x, y, z, text]) => map.addLabelToGroup({ x:x, y:y, z:z }, text));
        })
    , addLabelToCluster: ((v, text, group_name, max_distance = 16) => {
            max_distance = Math.sqrt((max_distance*max_distance)*2);

            function find_cluster(label) {
                let i = map.labels.length;
                while (--i >= 0) {
                    let cluster = map.labels[i];
                    if (cluster && cluster.type == "cluster" && cluster.text == label.text) {
                        // distance
                        let x = cluster.x - label.x;
                        let z = cluster.z - label.z;
                        if (Math.sqrt(x*x + z*z) <= max_distance) return cluster;
                    }
                }
            }
            function add_cluster(label) {
                let cluster = find_cluster(label);
                if (!cluster) return false;
                cluster.vectors.push({ x:label.x, y:label.y, z:label.z});
                function center (ary) {
                    let min = Math.min(...ary);
                    return min + ((Math.max(...ary) - min) >> 1);
                }
                cluster.x = center(cluster.vectors.map((v) => v.x));
                cluster.z = center(cluster.vectors.map((v) => v.z));
                return true;
            }
            let label = { x:v.x, y:v.y, z:v.z, text:text };
            if (! add_cluster(label))
                map.addLabel(
                    { ...label
                    , name: group_name
                    , type: "cluster"
                    , vectors: [ {x:v.x, y:v.y, z:v.z} ]
                    }
                    , min_zoom = v.min_zoom
                    );
        })
    , addNodeLabels: ((obj) => {
            function get_by_key_or_regex(object, key) {
                if (key in object) return object[key];
                for (const k in object)
                    if (k.startsWith('^') && new RegExp(k).test(key))
                        return object[k];
            }

            Object.entries(obj).forEach(([k,o]) => {
                if (o.found) o.name = o.found;
                o.min_zoom = (o.name in node_min_zoom) ? node_min_zoom[o.name] : 1;
                o.text = strip_mod_name(o.name)

                const func = get_by_key_or_regex(node_label_func, o.name);
                if (! func) {
                    map.addLabelToGroup(o, o.text, o.text);
                } else if (o.text = func(o)) {
                    if (o.text in node_min_zoom) o.min_zoom = node_min_zoom[o.text];
                    map.addLabelToGroup(o, o.text, o.text);
                }
            });
        })
    , addTool: ((name, opts = { title: null, onmove: null, onclick: null, cb: null }) => {
            map.tools[name] = opts;
        })
    , getLayer: ((y) => {
            if (y === undefined) return map.layer;
            y ||= 0;
            const map_block_y = Math.floor(y / MAP_BLOCKSIZE);
            const layer = map.layers.find((l) => l.from <= map_block_y && map_block_y <= l.to);
            return layer ?? ((y == 0) ? default_layer: { dimension: "y:"+y, y:y });
        })
    , getVector: ((label) => {
            let vector = { ...label };
            if (vector.y === undefined)
                vector.y = map.y ?? map.layer.y ?? map.layer.from * MAP_BLOCKSIZE;
            vector.y ||= 0;
            if (vector.x === undefined) vector.x = map.center.x;
            if (vector.z === undefined) vector.z = map.center.z;
            return vector;
        })
    , inViewport: ((label) => {
            const v = map.getVector(label);
            if (label.x === undefined && label.z === undefined)
                return (label.y == (map.y || 0)) && v;
            else if (map.getLayer(v.y).dimension == map.getLayer().dimension
                && map.offset.x <= v.x     && v.x     <= map.offset.x + map.size.x -1
                && map.offset.z <= (0-v.z) && (0-v.z) <= map.offset.z + map.size.z -1
                ) return v;
        })
    , setViewport: ((label, force=false) => {
            if (!force && map.inViewport(label)) {
                draw_labels();
            } else {
                let v = map.getVector(label);
                /*
                console.log("map.y:", map.y, "v:", map.getVector().y
                    , "v.y:", v.y, "label.y:", label.y
                    , "force:", force
                    , "dim:", map.getLayer().dimension, "->", map.getLayer(v.y).dimension
                    );
                */
                if (force || v.y != map.getVector().y) {
                    map.layer = map.getLayer(v.y);
                    //console.log("set layer:", map.layer);

                    if (map.layer.id === undefined || (label.x === undefined && label.z === undefined)) {
                        map.y = y.value = v.y
                        //console.log("set y:",map.y);
                        force = false;
                    } else {
                        if (map.y != v.y) force = true;
                    }
                    if (force) map.y = y.value = null;
                    //console.log("map.y:", map.y, "y.value:", y.value);
                }
                center.value = v.x + "," + v.z;
                //console.log("set center:", center.value, "layer:", map.layer);
                center.onchange();
                draw_poi();
            }
        })
    , setSelection: ((v1, v2) => {
            sel.start = v1;
            sel.end = v2;
            draw_sel();
        })
    };

var mouse =
    { button: 0
    , last: null
    , init: null
    , d: ""
    };

var _wait = 0;
function wait(add) {
    _wait += (add || 0);
    //console.log("wait " + (add || 0) + "=" + _wait);
    return _wait;
}

function mxz(e) {
    let o = document.getElementById("cMap").getBoundingClientRect();
    let m =
        // relative mouse coordinates
        { mx: e.clientX - o.left
        , my: e.clientY - o.top
        }

        // coresponding map coordinates
    m.bx = map.offset.x + Math.floor(m.mx / map.zoom);
    m.bz = 0 - (map.offset.z + Math.floor(m.my / map.zoom));
    return m;
}

window.onresize = function(event) {
    let cmap = document.getElementById("cMap");
    let r = document.getElementById("c").getBoundingClientRect();
    cmap.width  = r.width;
    cmap.height = r.height;
    if (event.type == "resize") {
        draw_map_center();
        //draw_poi();
    }
}

window.onload = function(event) {

    // labels
    {
        const sort_group = ((a,b) => {
                if (a.name < b.name)
                    return -1;
                else if (a.name > b.name)
                    return +1;
                else if (a.name == "POI")
                    return 0;
            });

        const sort_label = ((a,b) => {
                if (a.text < b.text)
                    return -1;
                else if (a.text > b.text)
                    return +1;
                else
                    return 0;
            });

        map.label_groups = map.label_groups.sort((a,b) => sort_group(a,b) ?? 0);
        map.labels       = map.labels.sort((a,b)       => sort_group(a,b) ?? sort_label(a,b));

        let debug_ary = [];
        for (let group of map.label_groups) {
            //let z = 2 ** Math.round((group.count ** (1/6)) / 1 -1);
            //let z = 2 ** Math.round((group.count ** (1/6)) -1) / 2;
            let z = 2 ** Math.round(group.count ** (1/5)) / 8;
            //let z = 2 ** Math.round(group.count ** (1/5)) / 16;
            //debug_ary.push([ group.count, z, group.min_zoom, group.name ]);
            group.min_zoom ??= z;
        }
        if (debug_ary.length)
            console.log("count:", debug_ary.sort((a, b) => { return b[0] - a[0] }));
    }

    // tools
    map.addTool = ((name, opts = { title: null, onmove: null, onclick: null, cb: null }) => {
        map.tools[name] = opts;
        let opt = document.createElement('option');
        opt.value = name;
        opt.innerHTML = map.tools[name].title || name;
        document.getElementById("tool").appendChild(opt);
    });

    for (let name in map.tools) map.addTool(name, map.tools[name]);

    this.onresize(event);

    let c = document.getElementById("c");
    c.onmousemove = mousemove;

//    document.getElementById('selection').onmousemove = mousemove;

    //cMap.onmousedown = function(e) {
    cMap.onmousedown = function(e) {
        //console.log("mouse down " + e.target.id);

        mouse.init = mouse.last = mxz(e);
        mouse.button = 1;

        if (mouse.d == "")
            mouse.d = "se";

        if (map.tool == "select") {
            if (mouse.d == "se") {
                let v = { x: mouse.init.bx, z: mouse.init.bz };
                map.setSelection({...v}, {...v});
            }

            document.getElementById("c").style.cursor = "crosshair";

            document.getElementById('koord')
                .style.backgroundColor = 'rgba(180,180,180, 0.9)';

            mousemove(e);
        } else if (map.tool == "move") {
            document.getElementById("c").style.cursor = "move";
        }

        draw_hud(e);
        e.preventDefault();
    }
    document.getElementById('selection').onmousedown = cMap.onmousedown;

    document.onmouseup = function(e) {
        //console.log("mouse up");
        if (mouse.button) {
            mouse.button = 0;
//            document.getElementById('selection').setAttribute("hidden", "");
            document.getElementById("c").style.cursor = "default";
            if (map.tool == "select") {
                document.getElementById('koord')
                    .style.backgroundColor = 'rgba(180,180,180, 0.7)';
                draw_map_fin();
            } else {
                let now = mxz(e);
                if (mouse.init.bx == now.bx && mouse.init.bz == now.bz) {
                    let t = map.tools[map.tool];
                    if (t && t.onclick) t.onclick(map.getVector({ x: now.bx, z: now.bz }));
                } else {
                    draw_map_fin();
                }
            }
        }
    }

    if (cMap.addEventListener && 1)
        cMap.addEventListener('wheel', wheel, false);

    [ "zoom", "grid" ].forEach(id =>
        document.getElementById(id).onchange = function() {
            if (wait()) return;
            map[id] = parseFloat(i = document.getElementById(id).value);
            //console.log("set " + id + " " + map[id] + " i "+i);
            draw_map_center();
            draw_poi();
        } );

    document.getElementById("center").onchange = function() {
        if (wait()) return;
        let ary = document.getElementById("center").value.split(",");
        if (2 > ary.length || ary.length > 3) return;
        if (ary.length == 3) map.y = parseInt(ary[2]) || 0;
        let i;
        if (! isNaN(i = parseInt(ary[0]))) map.center.x = i;
        if (! isNaN(i = parseInt(ary[ary.length-1]))) map.center.z = i;
        draw_map_center();
    }

    document.getElementById("y").onchange = function() {
        map.y = parseInt(this.value);
        draw_map_center();
    }

    document.getElementById("tool").onchange = function(e) {
        let t = map.tools[this.value];
        if (t && t.cb) this.value = t.cb(this.value) ?? map.tool;
        map.tool = this.value;
    }

    document.getElementById("poi").onchange = function() {
        map.setViewport(map.labels[this.value]);
    }

    // layers
    async function load_json(url) {
        const response = await fetch(url);
        if (response.ok) return await response.json();
    }

    async function load_layers() {
        const data = await load_json(window.location.origin + "/api/config");
        if (! data) return;
        for (let layer of data.layers) {
            map.layers[layer.id] = { ...layer, dimension: layer.name };
            map.addTool("layer_" + layer.id,
                { title: "switch to: " + layer.name
                , cb: (tool) => map.setViewport({x:0,y:layer.from * MAP_BLOCKSIZE, z:0}, force=true)
                });
        }
        init_layers();
    }

    function init_layers() {
        const ary = window.location.hash.substring(1).split("/").map(i => parseInt(i));
        if (ary.length) {
            const layer = map.layers.find((l) => l.id == (ary[0] || 0));
            map.zoom = Object.keys(zoom_args).find(k => zoom_args[k] === ary[1]) || 1;
            map.center.x = ary[2] || 0;
            map.center.z = ary[3] || 0;
            if (! isNaN(ary[4])) document.getElementById("y").value = map.y = ary[4];
            if (layer) map.layer = layer;
        }
        map.layer = map.getLayer();
        draw_map_center();
        draw_poi();

        // set current values
        [ "zoom", "grid", "tool" ].map(id => document.getElementById(id).value = map[id]);

        // select poi label
        for (let i = 0; i < map.labels.length; i++) {
            let v = map.inViewport(map.labels[i]);
            if (v && v.x == map.center.x && v.y == (map.y || 0) && v.z == map.center.z) {
                poi.value = i;
                break;
            }
        }
    }

    if (window.location.protocol != "file:") {
        load_layers(); // async
    } else {
        init_layers();
    }
}

function draw_poi() {
    function gen_optgroup(group, cb_filter) {
        let grp = document.createElement('optgroup');
        let grp_a = document.createAttribute("label");
        grp_a.value = group.name;
        if (group.min_zoom) {
            if (group.min_zoom > map.zoom)
                grp.setAttributeNode(document.createAttribute("disabled"));
            if (group.min_zoom != 1/32)
                grp_a.value += ' (zoom >= '
                    + ((group.min_zoom >= 1)
                        ? "x" + group.min_zoom
                        : "/" + 1/group.min_zoom
                      )
                    + ")";
        }
        grp.setAttributeNode(grp_a);

        map.labels
            .forEach((label, index) => {
                if (! cb_filter(label, index)) return;
                let opt = document.createElement('option');
                opt.value = index;
                let text = label.text || "";
                if (label.type == "cluster") text = label.vectors.length + ' ' + text;
                opt.innerHTML = (text)
                    + " (" + ((label.x != undefined) ? label.x : "")
                    + ((label.y != undefined) ? "," + label.y : "")
                    + "," + ((label.z != undefined) ? label.z : "")
                    + ")";
                grp.appendChild(opt);
        })
        return grp;
    }

    const value = parseInt(poi.value);
    while (poi.hasChildNodes()) poi.removeChild(poi.lastChild);

    map.label_groups
        .forEach(group => {
            const grp = gen_optgroup(group, (label, index) =>
                ( (group.name == "POI" || map.getLayer(label.y).dimension == map.getLayer().dimension)
                && label.name == group.name
                && (group.min_zoom === undefined || group.min_zoom <= map.zoom)
                ));
            if (grp.hasChildNodes()) poi.appendChild(grp);
        });

    poi.value = value;
}

function wheel(e) {
    let now = mxz(e);
    if (e.deltaY > 0 && map.zoom > 1/32)
        map.zoom /= 2;
    else if (e.deltaY < 0 && map.zoom < 32)
        map.zoom *= 2;
    else
        return;

    map.center.x = now.bx;
    map.center.z = now.bz;
    document.getElementById("zoom").value = map.zoom;
    draw_map_center();
    draw_poi();
}

function draw_map_center(lazy) {
    document.getElementById('selection').setAttribute("hidden", "");
    let cmap = document.getElementById("cMap");

    map.size.x = cmap.width  / map.zoom;
    map.size.z = cmap.height / map.zoom;

    let old_offset = { x: map.offset.x, z: map.offset.z };

    map.offset.x = map.center.x - cmap.width  / map.zoom / 2;
    map.offset.z = 0 - map.center.z - cmap.height / map.zoom / 2;

    let f = (map.zoom <= 8) ? 1 : map.zoom / 8;
    if (map.y)
        f = map.zoom;

    ix_size = 256 * f;
    iy_size = 256 * f;

    // block per image
    let b2i = ix_size / map.zoom;
    map.offset.x = Math.round(map.offset.x / b2i) * b2i;
    map.offset.z = Math.round(map.offset.z / b2i) * b2i + iy_offset;

    if (lazy && map.offset.x == old_offset.x && map.offset.z == old_offset.z) {
        //draw_hud();
        return;
    }

    draw_map(lazy);
}

function draw_map(lazy) {
    let cmap = document.getElementById("cMap");
    let ctx = cmap.getContext("2d");
    //console.log("start");

    let base_url = api_url + "/api/tile/" + map.getLayer().id + "/";
    let zoom_arg = zoom_args[map.zoom] || 12;

    if (map.y != undefined) {
        base_url = map_inspect_url + "/tile/" + map.y + "/";
        zoom_arg = 9;
    }

    let a = [];
    for (let iy = 0; iy < cmap.height / iy_size; iy ++) {
        for (let ix = 0; ix < cmap.width / ix_size; ix ++) {
            a.push(load_map_img
                ( ix * ix_size
                , iy * iy_size
                , base_url
                    + (Math.floor(map.offset.x * map.zoom / ix_size) + ix) + "/"
                    + (Math.floor(map.offset.z * map.zoom / iy_size) + iy) + "/"
                    + zoom_arg
                ));
        }
    }
    Promise.all(a);
}

function load_map_img(x, y, src) {
    wait(+1);

    return new Promise(() => {
        let img = new Image();

        function cb(event) {
            let c = document.getElementById("cMap").getContext("2d");
            c.clearRect(x, y, ix_size, iy_size);
            if (event.type == "load")
                c.drawImage(img, x, y, ix_size, iy_size);
            if (! wait(-1)) draw_map_fin();
        }

        img.src = src;
        img.onload = cb;
        img.onerror = cb;
    });
}

function draw_grid() {
    if (map.zoom * map.grid <= 2)
        return;

    let ctx = document.getElementById("cMap").getContext("2d");

//    ctx.beginPath();
    ctx.strokeStyle = "rgb(200,200,200)";
    ctx.lineWidth = 1;
    ctx.lineCap = "butt";

//    ctx.setLineDash([1,1]);

    ctx.beginPath();

    let xx = map.size.x * map.zoom * map.grid;
    let yy = map.size.z * map.zoom * map.grid;

    for (let y = 0; y < yy; y += map.zoom * map.grid) {
        ctx.moveTo(0, y);
        ctx.lineTo(xx, y);
    }
    for (let x = 0; x < xx; x += map.zoom * map.grid) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, yy);
    }

    ctx.stroke();
}

function draw_labels() {
    let ctx = document.getElementById("cMap").getContext("2d");
    ctx.font = Math.max(map.zoom,"10") + "px sans-serif";
    ctx.textBaseline = "middle";

    let t = ctx.getTransform();
    let sub = map.zoom/2;

    ctx.translate(-map.offset.x * map.zoom + sub, -map.offset.z * map.zoom + sub);
    ctx.beginPath();

    draw_node = (v) =>
        ctx.strokeRect(v.x * map.zoom - sub, (0-v.z) * map.zoom - sub, map.zoom,  -map.zoom);

    draw_label = (label) => {
        let text = label.text;
        if (label.type == "cluster") text = label.vectors.length + ' ' + text;
        if (label.y < 0) text += ' y:' + label.y;

        ctx.fillText(text, (label.x +1) * map.zoom, (0-label.z) * map.zoom - map.zoom);
        if (label.type == "cluster") {
            label.vectors.forEach(draw_node);
        } else {
            draw_node(label);
        }
    };

    ctx.shadowColor = "#000";
    ctx.shadowBlur = 1;
    ctx.shadowOffsetX = 1;
    ctx.shadowOffsetY = 1;

    ctx.lineWidth = 1
    ctx.strokeStyle = "#ccc";
    ctx.fillStyle = "#ccc";
    for(let i  = 0; i < poi.options.length; i++) {
        let option = poi.options[i];
        if (option.disabled) continue;
        let label = map.inViewport(map.labels[parseInt(option.value)]);
        if (label) {
            option.style.color = "#000";
            draw_label(label);
        } else {
            option.style.color = "#666";
        }
    }

    let i = parseInt(poi.value);
    if (!isNaN(i)) {
        let label = map.inViewport(map.labels[i]);
        if (label) {
            ctx.beginPath();
            ctx.strokeStyle = "#fff";
            ctx.fillStyle = "#fff";
            draw_label(label, i);
        }
    }

    // reset
    ctx.setTransform(t);
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    ctx.shadowBlur = 0;
}

function draw_map_fin() {

    if (mouse.button) return;

    if (map.cb_draw_map_fin) map.cb_draw_map_fin();

    draw_grid();
    draw_labels();
    draw_sel();
    draw_hud();
}

function draw_hud() {
    document.getElementById("zoom").value = map.zoom;

    document.getElementById("center").value =  map.center.x + "," + map.center.z;
    document.getElementById("offset").innerHTML = " | offset"
        + " X:" + map.offset.x + "(" + (map.offset.x / (ix_size / map.zoom)) + ")"
        + " Z:" + map.offset.z + "(" + ((map.offset.z-iy_offset) / (iy_size / map.zoom)) + ")"
        ;
    window.location.hash = "#" + [ map.layer.id ?? "", zoom_args[map.zoom], map.center.x, map.center.z, map.y ?? "" ].join("/");
}

function draw_sel() {
//    console.log("sel:", sel.start)
    if (! sel.start) return;
    let e = document.getElementById('selection');
    e.removeAttribute("hidden");

    let s = e.style;

    s.borderWidth = ((map.zoom >> 1) || 1) + "px";

    s.left = ((Math.min(sel.start.x, sel.end.x) - map.offset.x) * map.zoom) + "px";
    s.top  = ((Math.min(0-sel.start.z, 0-sel.end.z) - map.offset.z) * map.zoom ) + "px";
    s.width  = (Math.abs((sel.end.x) - (sel.start.x)) * map.zoom) + "px";
    s.height = (Math.abs((sel.end.z) - (sel.start.z)) * map.zoom) + "px";
}

// callbacks

function mousemove(e) {
    let now = mxz(e);
    let hud = document.getElementById("koord");
    if (map.tool == "select") {
        if (mouse.button) {
            if (mouse.d.includes("n"))
                sel.start.z = now.bz;
            else if (mouse.d.includes("s"))
                sel.end.z = now.bz;

            if (mouse.d.includes("w"))
                sel.start.x = now.bx;
            else if (mouse.d.includes("e"))
                sel.end.x = now.bx;

            draw_sel();
        } else if (sel.start) {
            let d = "";
            if (sel.start.z == now.bz)
                d = "n";
            else if (sel.end.z == now.bz)
                d = "s";

            if (sel.start.x == now.bx)
                d = d + "w";
            else if (sel.end.x == now.bx)
                d = d + "e";

            //hud.innerHTML = "X,Z:" + now.bx + "," + now.bz + "[" +d + "]";

            mouse.d = d;
            if (d != "")
                document.getElementById("c").style.cursor = d + "-resize";
            else
                document.getElementById("c").style.cursor = "default";
            mouse.last = now;
        }

    } else if (mouse.button) { // && map.tool == "move"
        // apply delta blocks
        let f = (map.zoom <= 1) ? 2 : 8; // FIXME: random f
        map.center.x += Math.round((mouse.last.mx - now.mx) / map.zoom * f);
        map.center.z -= Math.round((mouse.last.my - now.my) / map.zoom * f);

        mouse.last = now;
        draw_map_center(1);
    }
    if (sel.start) {
        let xx,zz;
        hud.innerHTML = " selected X,Z:"
            + sel.start.x + "," + sel.start.z
            + "  " +sel.end.x + "," + sel.end.z
            + " (" + (xx = Math.abs(sel.end.x - sel.start.x) +1)
            + "*" + (zz = Math.abs(sel.end.z - sel.start.z) +1)
            + "=" + (xx*zz)
            + ",d:" + Math.round(Math.sqrt(xx*xx+zz*zz)*10)/10
            + ")"
            ;
    } else {
        hud.innerHTML = "";
    }
    if (! (map.tool == "select" && mouse.button)) {
        let t = map.tools[map.tool];
        if (t && t.onmove) {
            let text = t.onmove(map.getVector({ x: now.bx, z: now.bz }));
            if (text) hud.innerHTML += " " + text;
        }
        //const layer = map.getLayer();
        hud.innerHTML = map.layer.dimension + ' [' + map.layer.id + ": " + map.layer.name + '] '
            //+ layer.dimension + '[' + layer.id + '] '
            + "X,Z:" + now.bx + "," + now.bz
            + " (" + Math.floor(now.bx / MAP_BLOCKSIZE)
            + "," + Math.floor((now.bz -iy_offset) / MAP_BLOCKSIZE)
            + ")" + hud.innerHTML
            ;
    }
}

// tools

function get_origin2d_url(v) {
    let zoom_arg = zoom_args[map.zoom] || 12;
    return api_url + "/#/map/" + map.getLayer(v.y).id
            + "/" + zoom_arg
            + "/" + Math.floor(v.x)
            + "/" + Math.floor(v.z)
            ;
}

map.addTool("origin2d",
    { title: "open origin 2d map"
    , onmove: get_origin2d_url
    , onclick: (v) => window.open(get_origin2d_url(v), 'origin2d').focus()
    });

function get_origin3d_url(v, south_up_offset = 40) {
    return api_url + "/#/view"
            + "/" + Math.floor(v.x)
            + "/" + (v.y + south_up_offset)
            + "/" + Math.floor(v.z - south_up_offset)

            + "/" + Math.floor(v.x)
            + "/" + (v.y + south_up_offset - .5)
            + "/" + Math.floor(v.z - south_up_offset +1)
            ;
}

map.addTool("origin3d",
    { title: "open origin 3d map"
    , onmove: get_origin3d_url
    , onclick: (v, south_up_offset) => window.open(get_origin3d_url(v, south_up_offset), 'origin3d').focus()
    });

// misc shared functions

function include(src) {
    let s = document.createElement("script");

    s.src = src;
    document.head.appendChild(s);
    //document.head.removeChild(document.head.lastChild);
}

function strip_mod_name(name) {
    let i = name.indexOf(':');
    return (i >= 0) ? name.substr(i+1) : name;
}
