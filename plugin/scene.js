// Figma main thread. This is a fixed command set, never an evaluator.
// Shared by scene operations and the file resource tools.
const sceneValues=(function(){
  const blendModes = ('NORMAL DARKEN MULTIPLY LINEAR_BURN COLOR_BURN LIGHTEN SCREEN LINEAR_DODGE ' +
    'COLOR_DODGE OVERLAY SOFT_LIGHT HARD_LIGHT DIFFERENCE EXCLUSION HUE SATURATION COLOR LUMINOSITY').split(' ');
  function check(ok, message) { if (!ok) throw Error(message); }
  function bounded(v, lo, hi, key) {
    check(typeof v === 'number' && isFinite(v) && v >= lo && v <= hi, key + ' out of bounds');
    return v;
  }
  function color(value) {
    check(typeof value === 'string', 'Expected hex color');
    if (value === 'none') return [];
    let h = value.replace(/^#/,'');
    check(/^(?:[\da-fA-F]{3}|[\da-fA-F]{6}|[\da-fA-F]{8})$/.test(h), 'Use #RGB, #RRGGBB, #RRGGBBAA or none');
    if (h.length === 3) h = h.split('').map(function(c){return c+c;}).join('');
    function channel(i) { return parseInt(h.slice(i,i+2),16)/255; }
    return [{type:'SOLID',color:{r:channel(0),g:channel(2),b:channel(4)},opacity:h.length===8?channel(6):1}];
  }
  function record(value,allowed,label) {
    check(value && typeof value==='object' && !Array.isArray(value), 'Expected '+label+' object');
    for (const k of Object.keys(value)) check(allowed.includes(k),'Unknown '+label+' field '+k);
  }
  function rgba(c) {
    const paint=color(c)[0];
    check(paint,'Expected a hex color');
    return {r:paint.color.r,g:paint.color.g,b:paint.color.b,a:paint.opacity};
  }
  function makePaint(raw) {
    if (typeof raw==='string') {
      const paint=color(raw)[0];
      check(paint,'Use none outside an array.');
      return paint;
    }
    record(raw,['type','stops','transform','opacity','visible','color'],'paint');
    let paint;
    if (raw.type==='SOLID') {
      check(raw.stops===undefined && raw.transform===undefined,'Unexpected gradient properties');
      paint=color(raw.color)[0];
      check(paint,'Expected a solid hex color');
    } else {
      check(['GRADIENT_LINEAR','GRADIENT_RADIAL','GRADIENT_ANGULAR','GRADIENT_DIAMOND'].includes(raw.type),'Invalid gradient type');
      check(raw.color===undefined && Array.isArray(raw.stops) && raw.stops.length>=2 && raw.stops.length<=32,
        'Use 2 to 32 ordered gradient stops');
      let prev=-1;
      const stops=raw.stops.map(function(stop) {
        record(stop,['position','color'],'stop');
        const pos=bounded(stop.position,0,1,'stop position');
        check(pos>=prev,'Gradient stops must be in ascending order');
        prev=pos;
        return {position:pos,color:rgba(stop.color)};
      });
      const matrix=raw.transform===undefined?[[1,0,0],[0,1,0]]:raw.transform;
      check(Array.isArray(matrix) && matrix.length===2,'Expected a 2x3 gradient transform');
      for (const row of matrix) {
        check(Array.isArray(row) && row.length===3,'Expected a 2x3 gradient transform');
        for (const n of row) bounded(n,-10000,10000,'transform');
      }
      check(Math.abs(matrix[0][0]*matrix[1][1]-matrix[1][0]*matrix[0][1])>1e-10,'Singular gradient transform');
      paint={type:raw.type,gradientStops:stops,gradientTransform:matrix};
    }
    if (raw.opacity!==undefined) paint.opacity=bounded(raw.opacity,0,1,'paint opacity');
    if (raw.visible!==undefined) {
      check(typeof raw.visible==='boolean','Invalid paint visibility');
      paint.visible=raw.visible;
    }
    return paint;
  }
  function makePaints(value) {
    if (value==='none') return [];
    if (!Array.isArray(value)) return [makePaint(value)];
    check(value.length<=12,'Use at most 12 paints.');
    return value.map(makePaint);
  }
  function effect(raw) {
    record(raw,['type','radius','visible','color','x','y','spread','blendMode'],'effect');
    const visible=raw.visible===undefined?true:raw.visible;
    check(typeof visible==='boolean','Invalid effect visibility');
    const result={type:raw.type,visible:visible,radius:bounded(raw.radius,0,1000,'blur radius')};
    if (raw.type==='LAYER_BLUR' || raw.type==='BACKGROUND_BLUR') {
      check(Object.keys(raw).every(function(k){return ['type','radius','visible'].includes(k);}), 'Unsupported blur field');
    } else {
      check(raw.type==='DROP_SHADOW'||raw.type==='INNER_SHADOW','Unsupported effect');
      result.color=rgba(raw.color===undefined?'#00000040':raw.color);
      result.offset={x:bounded(raw.x===undefined?0:raw.x,-5000,5000,'shadow x'),
        y:bounded(raw.y===undefined?0:raw.y,-5000,5000,'shadow y')};
      if (raw.spread!==undefined) result.spread=bounded(raw.spread,-5000,5000,'spread');
      result.blendMode=raw.blendMode===undefined?'NORMAL':raw.blendMode;
      check(blendModes.includes(result.blendMode),'Invalid shadow blend mode');
    }
    return result;
  }
  return {check:check,bounded:bounded,record:record,makePaint:makePaint,makePaints:makePaints,
    effect:effect,blendModes:blendModes};
})();
function resourcePaint(raw) { return sceneValues.makePaint(raw); }
function resourceEffect(raw) { return sceneValues.effect(raw); }

async function operate(tool, a) {
  const check=sceneValues.check,bounded=sceneValues.bounded,record=sceneValues.record,
    makePaints=sceneValues.makePaints,effect=sceneValues.effect,blendModes=sceneValues.blendModes;
  const page = figma.currentPage;
  const tag = 'ffMcpCreatedId';
  const factories = {
    FRAME:'createFrame', COMPONENT:'createComponent', RECTANGLE:'createRectangle',
    ELLIPSE:'createEllipse', LINE:'createLine', TEXT:'createText', VECTOR:'createVector',
    POLYGON:'createPolygon', STAR:'createStar', SECTION:'createSection', SLICE:'createSlice'
  };
  const kinds = Object.keys(factories).concat(['INSTANCE']);
  const textFields = ('text fontFamily fontStyle fontSize lineHeight letterSpacing align alignVertical ' +
    'textStyle textAutoResize textCase textDecoration paragraphSpacing paragraphIndent').split(' ');
  const layoutFields = ('gap padding layout clip primaryAlign counterAlign wrap counterGap ' +
    'strokesIncludedInLayout itemReverseZIndex gridRowCount gridColumnCount gridRowGap gridColumnGap').split(' ');
  const commonFields = ['name','x','y','width','height','visible','opacity','rotation','blendMode'];
  const paintsFields = ['fill','fillStyle','image','imageMode','stroke','strokeWidth','strokeAlign',
    'strokeCap','strokeJoin','dashPattern','effects'];
  const sizes = ['minWidth','minHeight','maxWidth','maxHeight','sizingHorizontal','sizingVertical','layoutPositioning'];
  const fields = commonFields.concat(paintsFields, sizes, layoutFields, textFields,
    ['constraints','radius','cornerSmoothing','componentId','overrides','vectorPaths','pointCount','innerRadius','arcData']);
  const enums = {
    align:['LEFT','CENTER','RIGHT','JUSTIFIED'], alignVertical:['TOP','CENTER','BOTTOM'],
    textAutoResize:['NONE','HEIGHT','WIDTH_AND_HEIGHT','TRUNCATE'],
    textCase:['ORIGINAL','UPPER','LOWER','TITLE','SMALL_CAPS','SMALL_CAPS_FORCED'],
    textDecoration:['NONE','UNDERLINE','STRIKETHROUGH'],
    strokeAlign:['CENTER','INSIDE','OUTSIDE'], strokeJoin:['MITER','BEVEL','ROUND'],
    strokeCap:['NONE','ROUND','SQUARE','ARROW_LINES','ARROW_EQUILATERAL','DIAMOND_FILLED','TRIANGLE_FILLED','CIRCLE_FILLED'],
    imageMode:['FILL','FIT'], blendMode:blendModes.concat(['PASS_THROUGH']),
    layout:['NONE','HORIZONTAL','VERTICAL','GRID'], layoutPositioning:['AUTO','ABSOLUTE'],
    primaryAlign:['MIN','MAX','CENTER','SPACE_BETWEEN','SPACE_AROUND','SPACE_EVENLY'],
    counterAlign:['MIN','MAX','CENTER','BASELINE'], sizingHorizontal:['HUG','FILL','FIXED'], sizingVertical:['HUG','FILL','FIXED']
  };
  function guard() {
    if (typeof assertContext === 'function') assertContext();
    check(figma.currentPage.id === page.id, 'Current page changed');
  }
  function onPage(node) {
    if (!node || node.removed || node.type === 'PAGE' || node.type === 'DOCUMENT') return false;
    let p = node.parent;
    while (p && p.type !== 'PAGE') p = p.parent;
    return !!p && p.id === page.id;
  }
  function mine(n) { return n.getPluginData(tag) === n.id; }
  function originals() { return typeof canEditExisting==='function' && canEditExisting(); }
  function resources() {
    guard();
    check(typeof canUseResources==='function' && canUseResources(),'Enable resource edits to create a style.');
  }
  function writable(n, instanceRoot) {
    guard();
    check(onPage(n), 'Node is no longer on the open page');
    let owned = true;
    for (let p = n; p.type !== 'PAGE'; p = p.parent) {
      check(!p.locked && !p.remote, 'Locked or remote layers are protected');
      check(p.type !== 'INSTANCE' || (instanceRoot && p.id === n.id),
        'Use overrides on the instance, not structural edits inside it.');
      if (!mine(p)) owned = false;
    }
    check(owned || originals(),
      'Original layers are protected. Enable edits in the plugin to modify this layer.');
  }
  async function resolve() {
    check(typeof a.id === 'string' && a.id.length <= 160, 'Missing node id');
    const n = await figma.getNodeByIdAsync(a.id);
    guard();
    check(onPage(n), 'Node not found on the open page');
    return n;
  }
  function brief(n) {
    return {id:n.id, name:n.name.slice(0,240), type:n.type, x:n.x, y:n.y,
      width:n.width, height:n.height, createdByBridge:mine(n)};
  }
  function hex(c) {
    function byte(v) { return ('0' + Math.round(255*v).toString(16)).slice(-2); }
    return '#' + byte(c.r) + byte(c.g) + byte(c.b) + (typeof c.a==='number' && c.a<1 ? byte(c.a) : '');
  }
  function paints(p) {
    if (!Array.isArray(p)) return 'mixed';
    return p.slice(0,6).map(function(f) {
      const item={type:f.type, color:f.color ? hex(f.color) : undefined, opacity:f.opacity, visible:f.visible};
      if (f.gradientStops) {
        item.stops=f.gradientStops.slice(0,32).map(function(s){return {position:s.position,color:hex(s.color)};});
        item.transform=f.gradientTransform;
      }
      if (f.scaleMode) item.scaleMode=f.scaleMode;
      if (f.boundVariables) item.boundVariables=f.boundVariables;
      return item;
    });
  }
  const inspectTasks = [], inspectedStyles = new Map();
  function inspectStyle(b, key, id) {
    if (!id || typeof id !== 'string') return;
    b[key+'Id'] = id;
    if (typeof figma.getStyleByIdAsync !== 'function') return;
    if (!inspectedStyles.has(id)) inspectedStyles.set(id,figma.getStyleByIdAsync(id).catch(function(){return null;}));
    inspectTasks.push(inspectedStyles.get(id).then(function(style){
      if (style) b[key] = style.name.slice(0,240);
    }));
  }
  let remaining = 400, chars = 65536, detailBytes=128000;
  function detail(b,key,value) {
    if (value===undefined || value===figma.mixed) return;
    if (detailBytes>0) {
      const serialized=JSON.stringify(value);
      if (serialized && serialized.length<=detailBytes) {
        detailBytes-=serialized.length; b[key]=value; return;
      }
    }
    b.detailsTruncated=true;
  }
  function tree(n, depth) {
    remaining--;
    const b = brief(n);
    b.visible = n.visible; b.locked = n.locked; b.opacity = n.opacity; b.rotation = n.rotation;
    if (n.parent) b.parentId=n.parent.id;
    if (n.blendMode && n.blendMode!=='NORMAL' && n.blendMode!=='PASS_THROUGH') b.blendMode=n.blendMode;
    if (n.constraints) b.constraints=n.constraints;
    if (n.effects && n.effects.length) detail(b,'effects',n.effects.slice(0,12));
    if ('reactions' in n && n.reactions.length) detail(b,'reactions',n.reactions.slice(0,32));
    if ('componentPropertyReferences' in n && n.componentPropertyReferences)
      detail(b,'componentPropertyReferences',n.componentPropertyReferences);
    if (n.boundVariables && Object.keys(n.boundVariables).length) detail(b,'boundVariables',n.boundVariables);
    if (n.type==='VECTOR') detail(b,'vectorPaths',n.vectorPaths);
    if (n.type==='ELLIPSE') b.arcData=n.arcData;
    if (n.type==='POLYGON'||n.type==='STAR') b.pointCount=n.pointCount;
    if (n.type==='STAR') b.innerRadius=n.innerRadius;
    if (n.type==='INSTANCE') detail(b,'componentProperties',n.componentProperties);
    if (n.type==='COMPONENT' || n.type==='COMPONENT_SET') {
      // Figma rejects componentPropertyDefinitions on individual variants.
      if (n.parent.type==='COMPONENT_SET') detail(b,'variantProperties',n.variantProperties);
      else detail(b,'componentPropertyDefinitions',n.componentPropertyDefinitions);
    }
    if ('fills' in n) detail(b,'fills',paints(n.fills));
    if ('strokes' in n && n.strokes.length) {
      detail(b,'strokes',paints(n.strokes)); b.strokeAlign=n.strokeAlign;
      if (typeof n.strokeWeight==='number') b.strokeWidth=n.strokeWeight;
      if (n.dashPattern && n.dashPattern.length) b.dashPattern=n.dashPattern.slice(0,32);
    }
    if ('cornerRadius' in n && typeof n.cornerRadius === 'number') b.radius = n.cornerRadius;
    else if ('topLeftRadius' in n) b.radius=[n.topLeftRadius,n.topRightRadius,n.bottomRightRadius,n.bottomLeftRadius];
    if (n.cornerSmoothing) b.cornerSmoothing=n.cornerSmoothing;
    if (n.type === 'TEXT') {
      b.text = n.characters.slice(0,Math.min(4096,chars));
      chars -= b.text.length;
      if (b.text.length < n.characters.length) b.textTruncated = true;
      if (n.fontName !== figma.mixed) { b.fontFamily = n.fontName.family; b.fontStyle = n.fontName.style; }
      if (n.fontSize !== figma.mixed) b.fontSize = n.fontSize;
      b.align = n.textAlignHorizontal;
      b.alignVertical=n.textAlignVertical;
      for (const key of ['textCase','textDecoration','paragraphSpacing','paragraphIndent']) {
        if (n[key]!==figma.mixed) b[key]=n[key];
      }
      if (n.fontName===figma.mixed && n.getStyledTextSegments && b.text.length)
        detail(b,'runs',n.getStyledTextSegments(['fontName','fontSize','textStyleId'],0,b.text.length).slice(0,100));
    }
    if ('layoutMode' in n) {
      b.layout=n.layoutMode; b.clip=n.clipsContent;
      if (n.layoutMode !== 'NONE') {
        b.padding=[n.paddingTop,n.paddingRight,n.paddingBottom,n.paddingLeft];
        if (n.layoutMode==='GRID') {
          for (const k of ['gridRowCount','gridColumnCount','gridRowGap','gridColumnGap']) b[k]=n[k];
        } else {
          b.gap=n.itemSpacing; b.primaryAlign=n.primaryAxisAlignItems; b.counterAlign=n.counterAxisAlignItems;
          b.wrap=n.layoutWrap==='WRAP';
          if (b.wrap) b.counterGap=n.counterAxisSpacing;
        }
      }
    }
    if ('layoutSizingHorizontal' in n) {
      b.sizingHorizontal=n.layoutSizingHorizontal; b.sizingVertical=n.layoutSizingVertical;
      b.minWidth=n.minWidth; b.minHeight=n.minHeight;
      b.maxWidth=n.maxWidth; b.maxHeight=n.maxHeight;
      if (n.layoutPositioning==='ABSOLUTE') b.layoutPositioning=n.layoutPositioning;
    }
    if (n.type==='TEXT') {
      b.textAutoResize=n.textAutoResize;
      if (n.lineHeight && n.lineHeight.unit==='PIXELS') b.lineHeight=n.lineHeight.value;
      if (n.letterSpacing && n.letterSpacing.unit==='PIXELS') b.letterSpacing=n.letterSpacing.value;
      inspectStyle(b,'textStyle',n.textStyleId);
    }
    if ('fillStyleId' in n) inspectStyle(b,'fillStyle',n.fillStyleId);
    if ('strokeStyleId' in n) inspectStyle(b,'strokeStyle',n.strokeStyleId);
    if ('effectStyleId' in n) inspectStyle(b,'effectStyle',n.effectStyleId);
    if ('gridStyleId' in n) inspectStyle(b,'gridStyle',n.gridStyleId);
    if (n.type==='INSTANCE' && n.getMainComponentAsync) {
      inspectTasks.push(n.getMainComponentAsync().then(function(c){
        if (c && onPage(c)) b.componentId=c.id;
      }).catch(function(){}));
    }
    if ('children' in n) {
      const kids = n.children;
      b.childCount = kids.length;
      if (depth > 0) {
        b.children = [];
        for (let i=0; i<kids.length && remaining>0; i++) b.children.push(tree(kids[i],depth-1));
        if (b.children.length !== kids.length) b.truncated = true;
      }
    }
    return b;
  }
  guard();
  a = a || {};
  if (tool === 'status') {
    const nodes = page.children;
    return {file:figma.root.name, page:page.name, pageId:page.id, sceneVersion:'3.0.0',
      selection:page.selection.slice(0,100).map(function(n){return n.id;}),
      frames:nodes.slice(0,250).map(brief), total:nodes.length};
  }
  if (tool === 'inspect') {
    check(a.depth===undefined || Number.isInteger(a.depth),'Expected integer depth');
    const n = await resolve();
    const result=tree(n,a.depth === undefined ? 2 : bounded(a.depth,0,10,'depth'));
    await Promise.all(inspectTasks);
    guard();
    check(onPage(n),'Node moved during inspect');
    return result;
  }
  if (tool === 'export_png') {
    const n = await resolve();
    const s = a.scale === undefined ? Math.min(1,1800/Math.max(1,n.width,n.height)) :
      bounded(a.scale,0.01,4,'scale');
    check(n.width*s <= 8192 && n.height*s <= 8192 && n.width*n.height*s*s <= 12000000,
      'Export too large. Reduce scale.');
    const bytes = await n.exportAsync({format:'PNG',constraint:{type:'SCALE',value:s},useAbsoluteBounds:true});
    guard();
    check(onPage(n) && bytes.length <= 4*1024*1024, 'Node moved or PNG larger than 4 MiB. Reduce scale.');
    return {png:figma.base64Encode(bytes)};
  }
  function shape(v) {
    const type=v.type,p=v.p;
    if (p.constraints!==undefined) {
      record(p.constraints,['horizontal','vertical'],'constraints');
      for (const axis of ['horizontal','vertical']) check(['MIN','CENTER','MAX','STRETCH','SCALE'].includes(p.constraints[axis]),'Invalid '+axis+' constraint');
    }
    if (p.radius!==undefined || p.cornerSmoothing!==undefined) {
      check(['RECTANGLE','STAR','POLYGON','VECTOR','INSTANCE','COMPONENT_SET','FRAME','COMPONENT','BOOLEAN_OPERATION'].includes(type),'Unsupported corners');
      if (Array.isArray(p.radius)) {
        check(p.radius.length===4 && ['RECTANGLE','FRAME','COMPONENT','COMPONENT_SET','INSTANCE'].includes(type),'Use [TL,TR,BR,BL] for rectangular corners');
        for (const value of p.radius) bounded(value,0,25000,'corner radius');
      } else if (p.radius!==undefined) bounded(p.radius,0,25000,'corner radius');
    }
    if (p.dashPattern!==undefined) {
      check(Array.isArray(p.dashPattern) && p.dashPattern.length<=32,'Invalid dashPattern');
      for (const n of p.dashPattern) bounded(n,0.01,5000,'dash');
    }
    if (p.pointCount!==undefined) check(['POLYGON','STAR'].includes(type)&&Number.isInteger(p.pointCount),'Use an integer pointCount for polygons or stars.');
    if (p.innerRadius!==undefined) check(type==='STAR','innerRadius requires a star');
    if (p.arcData!==undefined) {
      check(type==='ELLIPSE','arcData requires an ellipse');
      record(p.arcData,['startingAngle','endingAngle','innerRadius'],'arcData');
      bounded(p.arcData.startingAngle,-2*Math.PI,2*Math.PI,'startingAngle (radians)');
      bounded(p.arcData.endingAngle,-2*Math.PI,2*Math.PI,'endingAngle (radians)');
      bounded(p.arcData.innerRadius,0,1,'arc innerRadius');
    }
    if (p.vectorPaths!==undefined) {
      check(type==='VECTOR' && Array.isArray(p.vectorPaths) && p.vectorPaths.length && p.vectorPaths.length<=128,'Use 1–128 VECTOR paths.');
      let length=0;
      v.paths=p.vectorPaths.map(function(path) {
        record(path,['data','windingRule'],'vector path');
        const rule=path.windingRule===undefined?'NONZERO':path.windingRule;
        check(['NONZERO','EVENODD','NONE'].includes(rule),'Invalid windingRule');
        check(typeof path.data==='string' && (length+=path.data.length)<=200000 &&
          /^\s*M[\s0-9+.,eEMLQCZ-]+$/.test(path.data),'Use Figma absolute M/L/Q/C/Z paths, up to 200k characters.');
        const tokens=path.data.replace(/([MLQCZ])/g,' $1 ').trim().split(/[\s,]+/);
        const arity={M:2,L:2,Q:4,C:6,Z:0};
        for (let i=0;i<tokens.length;) {
          const command=tokens[i++],size=arity[command];
          check(size!==undefined,'Use explicit path commands');
          for (let j=0;j<size;j++,i++) bounded(Number(tokens[i]),-1000000,1000000,'vector coordinate');
        }
        return {windingRule:rule,data:tokens.join(' ')};
      });
    }
  }
  const fonts = [], ranges = {
    x:[-1000000,1000000],y:[-1000000,1000000],width:[0.01,50000],height:[0,50000],
    opacity:[0,1],strokeWidth:[0,1000],rotation:[-180,180],fontSize:[1,1000],
    lineHeight:[1,5000],letterSpacing:[-1000,1000],gap:[-1000,5000],minWidth:[0,50000],minHeight:[0,50000],
    maxWidth:[0,50000],maxHeight:[0,50000],paragraphSpacing:[0,5000],paragraphIndent:[0,5000],
    pointCount:[3,1000],innerRadius:[0,1],counterGap:[0,5000],cornerSmoothing:[0,1],
    gridColumnCount:[1,100],gridRowCount:[1,100],gridColumnGap:[0,5000],gridRowGap:[0,5000]
  };
  function need(f) {
    check(f && f !== figma.mixed && typeof f.family === 'string' && typeof f.style === 'string' &&
      f.family.length>0 && f.family.length<160 && f.style.length>0 && f.style.length<160,'Invalid or mixed font');
    if (!fonts.some(function(g){return g.family===f.family && g.style===f.style;})) fonts.push(f);
    check(fonts.length<=48,'Too many different fonts');
    return f;
  }
  const styleUse = {fillStyle:new Map(), textStyle:new Map()};
  const references = [];
  function declareStyle(key,name,v) {
    check(typeof name==='string' && name.trim()===name && name.length>0 && name.length<=240 &&
      !/[\x00-\x1F\x7F]/.test(name),'Invalid '+key+' name');
    const styles=styleUse[key];
    if (!styles.has(name)) styles.set(name,{key:key,name:name});
    const rec=styles.get(name);
    if (!rec.seed || (key==='fillStyle' && !rec.seed.fills && v.fills)) rec.seed=v;
    v[key]=rec;
  }
  function frame(type) { return type==='FRAME' || type==='COMPONENT' || type==='COMPONENT_SET'; }
  function auto(layout) {return layout==='VERTICAL' || layout==='HORIZONTAL';}
  let count = 0;
  function plan(p, existing, depth) {
    check(++count <= 400 && depth <= 12, 'Maximum 400 layers and 12 nested levels');
    check(p && typeof p === 'object' && !Array.isArray(p),'Expected layer properties');
    const type = existing ? existing.type : p.type;
    check(kinds.includes(type) || (existing && ['COMPONENT_SET','GROUP','BOOLEAN_OPERATION'].includes(type)),'Unsupported layer type');
    const keys = Object.keys(p);
    check(keys.length > 0,'Empty spec');
    for (const key of keys) {
      if (!existing && (key==='type' || key==='children')) continue;
      check(fields.indexOf(key)>=0,'Unknown or immutable field '+key);
      const clearBound=p[key]===null && ['minWidth','minHeight','maxWidth','maxHeight'].includes(key);
      if (ranges[key] && !clearBound) bounded(p[key],ranges[key][0],ranges[key][1],key);
      if (enums[key]) check(enums[key].includes(p[key]),'Invalid '+key);
      if (['visible','clip','wrap','strokesIncludedInLayout','itemReverseZIndex'].includes(key))
        check(typeof p[key]==='boolean',key+' requires a boolean');
      if (key==='gridColumnCount' || key==='gridRowCount') check(Number.isInteger(p[key]),key+' must be an integer');
      if (textFields.indexOf(key)>=0) check(type==='TEXT','Text field on non-text layer');
      if (layoutFields.includes(key)) check(frame(type),'Layout requires a frame or component');
      if (key==='componentId') check(!existing && type==='INSTANCE','Only new instances accept componentId');
      if (key==='overrides') check(type==='INSTANCE','overrides are for instances');
      if (type==='SLICE' || type==='SECTION') check(['name','visible','x','y','width','height'].includes(key)
        || (type==='SECTION' && ['fill','fillStyle','stroke','strokeWidth','strokeJoin','strokeAlign','dashPattern'].includes(key)),'Unsupported '+type+' field '+key);
      if (type==='GROUP') check(commonFields.includes(key)||key==='effects'||key==='constraints','Unsupported group field '+key);
    }
    const v = {p:p, type:type, children:[],depth:depth};
    shape(v);
    if (p.effects!==undefined) {
      check(Array.isArray(p.effects)&&p.effects.length<=16,'Use up to 16 effects');
      v.effects=p.effects.map(effect);
    }
    if (type==='INSTANCE') {
      if (!existing) check(typeof p.componentId==='string' && p.componentId.length>0 && p.componentId.length<=160,'Missing componentId');
      const overrides=p.overrides===undefined?{}:p.overrides;
      check(overrides && typeof overrides==='object' && !Array.isArray(overrides),'overrides must be a text dictionary');
      v.overrides=Object.keys(overrides).map(function(name) {
        const value=overrides[name];
        check(name.length>0 && name.length<=240 && typeof value==='string' && value.length<=20000,'Invalid text override');
        return {name:name,value:value};
      });
      check(v.overrides.length<=400,'Too many overrides');
      if (!existing) references.push(v);
      else if (v.overrides.length) overrideTargets(existing,v,true);
    }
    if (p.name!==undefined) check(typeof p.name==='string' && p.name.length<=240,'Invalid name');
    if (p.height!==undefined) check(type==='LINE'?p.height===0:p.height>0,'Invalid height');
    if (p.fill!==undefined) { check(type!=='LINE','Use stroke for lines'); v.fills = makePaints(p.fill); }
    if (p.stroke!==undefined) v.strokes = makePaints(p.stroke);
    if (p.imageMode!==undefined) check(p.image!==undefined,'Use imageMode with image');
    if (p.image!==undefined) {
      check(typeof p.image==='string' && p.image.length<=8000000 && type!=='LINE' && !v.fills,
        'Use base64 PNG or JPEG instead of fill');
      const bytes = figma.base64Decode(p.image.replace(/^data:image\/(?:png|jpeg);base64,/, ''));
      check((bytes[0]===137&&bytes[1]===80&&bytes[2]===78&&bytes[3]===71)||
        (bytes[0]===255&&bytes[1]===216&&bytes[2]===255),'Invalid PNG/JPEG');
      v.fills = [{type:'IMAGE',imageHash:figma.createImage(bytes).hash,scaleMode:p.imageMode||'FILL'}];
    }
    if (p.fillStyle!==undefined) {
      check(type!=='LINE' && p.image===undefined && p.fill!=='none','fillStyle requires a paint or a named style');
      declareStyle('fillStyle',p.fillStyle,v);
    }
    if (p.textStyle!==undefined) declareStyle('textStyle',p.textStyle,v);
    if (p.padding!==undefined) {
      v.pad = Array.isArray(p.padding)? p.padding : [p.padding,p.padding,p.padding,p.padding];
      check(v.pad.length===4,'Padding must be a number or [top,right,bottom,left]');
      for (const k of v.pad) bounded(k,0,5000,'padding');
    }
    if (type==='TEXT') {
      if (p.text!==undefined) check(typeof p.text==='string' && p.text.length<=20000,'Invalid text');
      const old = existing ? existing.fontName : {family:'Inter',style:'Regular'};
      v.oldFont=old;
      // Moving or repainting old text should still work when its font is missing.
      if (!existing || keys.some(function(k){return textFields.includes(k);})) {
        if (existing && old===figma.mixed) {
          for (const f of existing.getRangeAllFontNames(0,existing.characters.length)) need(f);
        } else need(old);
      }
      if (!existing || p.fontFamily!==undefined || p.fontStyle!==undefined) {
        v.font=need({family:p.fontFamily===undefined?old.family:p.fontFamily,
          style:p.fontStyle===undefined?old.style:p.fontStyle});
      }
    }
    if (p.children!==undefined) {
      check((frame(type)||type==='SECTION') && Array.isArray(p.children),'Children require a frame, section or component');
      v.children = p.children.map(function(child){return plan(child,null,depth+1);});
    }
    return v;
  }
  function trustedMaster(n, target) {
    check(n && n.type==='COMPONENT' && onPage(n) && !n.remote,'Component must be local and on the active page');
    writable(n,false);
    for (let t=target;t && t.type!=='PAGE';t=t.parent) {
      check(t.id!==n.id,'Cannot recursively instantiate a component');
    }
  }
  function visitChildren(parent,depth,insideInstance,fn) {
    if (!('children' in parent)) return;
    for (const child of parent.children) {
      check(!child.locked && (insideInstance || mine(child) || originals()),'Component contains protected layers');
      fn(child,depth);
      visitChildren(child,depth+1,insideInstance || child.type==='INSTANCE',fn);
    }
  }
  function overrideTargets(n,v,prepare) {
    const found=new Map();
    let visited=0;
    visitChildren(n,v.depth+1,n.type==='INSTANCE',function(child,depth){
      check(++visited<=400 && depth<=12,'Maximum 400 layers and 12 nested levels, including instance contents');
      if (prepare) check(++count<=400,'Maximum 400 layers including instance contents');
      if (child.type==='TEXT' && v.overrides.some(function(o){return o.name===child.name;})) {
        check(!found.has(child.name),'Duplicate text override name '+child.name);
        found.set(child.name,child);
      }
    });
    if (prepare) v.expanded=visited;
    else check(v.expanded===visited,'Instance contents changed. Inspect before editing.');
    for (const o of v.overrides) {
      const t=found.get(o.name);
      check(t,'Unknown text override '+o.name);
      if (prepare) {
        if (t.fontName===figma.mixed) {
          for (const f of t.getRangeAllFontNames(0,t.characters.length)) need(f);
        } else need(t.fontName);
      }
    }
    if (!prepare) for (const o of v.overrides) found.get(o.name).characters=o.value;
  }
  async function resolveReferences(target) {
    const lookup=new Map();
    for (const v of references) {
      const id=v.p.componentId;
      if (!lookup.has(id)) lookup.set(id,figma.getNodeByIdAsync(id));
    }
    await Promise.all(references.map(async function(v){
      v.component=await lookup.get(v.p.componentId);
      guard();
      trustedMaster(v.component,target);
      overrideTargets(v.component,v,true);
    }));
  }
  function validateLayout(v,parentLayout,existing,parentType) {
    const p=v.p;
    const source=existing || v.component;
    const layout=p.layout===undefined?(source?source.layoutMode:'NONE'):p.layout;
    if (v.type==='SECTION') check(!parentType || parentType==='SECTION' || parentType==='PAGE','Place sections on a page or in another section.');
    if (p.primaryAlign!==undefined || p.counterAlign!==undefined || p.wrap!==undefined || p.counterGap!==undefined || p.gap!==undefined)
      check(auto(layout),'Alignment, gap and wrap require horizontal or vertical auto layout');
    if (p.wrap===true || p.counterGap!==undefined) check(layout==='HORIZONTAL','Wrap requires horizontal layout.');
    if (p.counterGap!==undefined) check(p.wrap===true || (p.wrap===undefined && source && source.layoutWrap==='WRAP'),'counterGap needs wrap.');
    if (p.counterAlign==='BASELINE') check(layout==='HORIZONTAL','Baseline requires horizontal layout.');
    for (const key of ['gridRowCount','gridColumnCount','gridRowGap','gridColumnGap'])
      if (p[key]!==undefined) check(layout==='GRID','Grid fields require GRID layout');
    if (layout==='GRID' && !existing) {
      const rows=p.gridRowCount||1,cols=p.gridColumnCount||1;
      check(rows*cols>=v.children.length,'Set gridRowCount and gridColumnCount to fit all grid children.');
    }
    if (p.layoutPositioning!==undefined) check(auto(parentLayout) || parentLayout==='GRID','Positioning requires an auto-layout parent.');
    for (const dim of ['Width','Height']) {
      const min=p['min'+dim]===undefined?(source && source['min'+dim]):p['min'+dim];
      const max=p['max'+dim]===undefined?(source && source['max'+dim]):p['max'+dim];
      if (typeof min==='number' && typeof max==='number') check(min<=max,'Minimum '+dim+' exceeds maximum');
    }
    for (const key of ['sizingHorizontal','sizingVertical']) {
      if (p[key]==='HUG') check(auto(layout) || layout==='GRID' || v.type==='TEXT','HUG requires auto layout or text');
      if (p[key]==='FILL') check((auto(parentLayout)||parentLayout==='GRID') && p.layoutPositioning!=='ABSOLUTE','FILL requires an auto-layout parent and normal flow');
    }
    for (const child of v.children) validateLayout(child,layout,null,v.type);
  }
  async function resolveStyles(key) {
    const group=styleUse[key];
    if (!group.size) return;
    const local=key==='fillStyle'?await figma.getLocalPaintStylesAsync():await figma.getLocalTextStylesAsync();
    guard();
    for (const style of local) {
      if (style.remote || !group.has(style.name)) continue;
      const rec=group.get(style.name);
      check(!rec.style,'Multiple local styles named '+style.name);
      rec.style=style;
    }
    group.forEach(function(rec){
      if (rec.style) {
        if (key==='textStyle') need(rec.style.fontName);
      } else {
        const seed=rec.seed;
        resources();
        if (key==='fillStyle') check(seed.fills && seed.fills.length,'New fillStyle needs a paint: '+rec.name);
        else if (!seed.font) seed.font=need(seed.oldFont);
      }
    });
  }
  function textAppearance(n,v,fresh) {
    const p=v.p;
    if (v.font) n.fontName=v.font;
    if (fresh || p.fontSize!==undefined) n.fontSize=p.fontSize===undefined?16:p.fontSize;
    if (p.lineHeight!==undefined) n.lineHeight={unit:'PIXELS',value:p.lineHeight};
    if (p.letterSpacing!==undefined) n.letterSpacing={unit:'PIXELS',value:p.letterSpacing};
    for (const key of ['textCase','textDecoration','paragraphSpacing','paragraphIndent']) {
      if (p[key]!==undefined) n[key]=p[key];
    }
  }
  const createdStyles=[];
  function makeStyles() {
    for (const group of [styleUse.fillStyle,styleUse.textStyle]) group.forEach(function(rec){
      if (rec.style) return; // Local user edits are authoritative.
      resources();
      const paint=rec.key==='fillStyle';
      const style=paint?figma.createPaintStyle():figma.createTextStyle();
      createdStyles.push(style);
      if (style.setPluginData) style.setPluginData(tag,style.id);
      style.name=rec.name;
      if (paint) style.paints=rec.seed.fills;
      else textAppearance(style,rec.seed,true);
      rec.style=style;
    });
  }
  function sizeNode(n,p) {
    // Let a new upper bound move past the previous minimum, and vice versa.
    if (p.minWidth!==undefined && p.maxWidth!==undefined) n.maxWidth=null;
    if (p.minHeight!==undefined && p.maxHeight!==undefined) n.maxHeight=null;
    if (p.minWidth!==undefined) n.minWidth=p.minWidth;
    if (p.minHeight!==undefined) n.minHeight=p.minHeight;
    if (p.maxWidth!==undefined) n.maxWidth=p.maxWidth;
    if (p.maxHeight!==undefined) n.maxHeight=p.maxHeight;
    if (p.sizingHorizontal!==undefined) n.layoutSizingHorizontal=p.sizingHorizontal;
    if (p.sizingVertical!==undefined) n.layoutSizingVertical=p.sizingVertical;
  }
  const styled=[];
  async function bindStyles(target) {
    let failure;
    await Promise.all(styled.map(async function(pair) {
      const n=pair.node,v=pair.spec;
      try {
        guard();
        if (target) writable(target,tool==='update');
        writable(n,true);
        check(n.parent.id===pair.parentId,'Layer moved during style binding');
        if (v.textStyle) {
          await n.setTextStyleIdAsync(v.textStyle.style.id);
          guard();
          if (target) writable(target,tool==='update');
          writable(n,true);
          check(n.parent.id===pair.parentId,'Layer moved during style binding');
        }
        if (v.fillStyle) await n.setFillStyleIdAsync(v.fillStyle.style.id);
      } catch(e) {if (!failure) failure=e;}
    }));
    if (failure) throw failure;
    guard();
    if (target) writable(target,tool==='update');
  }
  function apply(n,v,fresh) {
    const p=v.p;
    if (v.textStyle || v.fillStyle) styled.push({node:n,spec:v,parentId:n.parent.id});
    if (v.paths) n.vectorPaths=v.paths;
    if (p.layoutPositioning!==undefined) n.layoutPositioning=p.layoutPositioning;
    if (n.type==='TEXT') {
      textAppearance(n,v,fresh);
      if (p.align!==undefined) n.textAlignHorizontal=p.align;
      if (p.alignVertical!==undefined) n.textAlignVertical=p.alignVertical;
      if (p.text!==undefined) n.characters=p.text;
    }
    if (p.name!==undefined) n.name=p.name;
    if (p.layout!==undefined) {
      n.layoutMode=p.layout;
      if (fresh && auto(p.layout)) {
        n.primaryAxisSizingMode='FIXED';
        n.counterAxisSizingMode='FIXED';
      }
    }
    if (p.clip!==undefined) n.clipsContent=p.clip;
    if (p.wrap!==undefined) n.layoutWrap=p.wrap?'WRAP':'NO_WRAP';
    if (p.counterGap!==undefined) n.counterAxisSpacing=p.counterGap;
    for (const k of ['gridRowCount','gridColumnCount','gridRowGap','gridColumnGap','strokesIncludedInLayout','itemReverseZIndex']) {
      if (p[k]!==undefined) n[k]=p[k];
    }
    if (p.primaryAlign!==undefined) n.primaryAxisAlignItems=p.primaryAlign;
    if (p.counterAlign!==undefined) n.counterAxisAlignItems=p.counterAlign;
    if (v.pad) {
      n.paddingTop=v.pad[0]; n.paddingRight=v.pad[1];
      n.paddingBottom=v.pad[2]; n.paddingLeft=v.pad[3];
    }
    if (p.gap!==undefined) n.itemSpacing=p.gap;
    if (p.width!==undefined || p.height!==undefined) {
      const width=p.width===undefined?n.width:p.width, height=p.height===undefined?n.height:p.height;
      if (n.type==='SECTION') n.resizeWithoutConstraints(width,height);
      else n.resize(width,height);
      if (n.type==='TEXT') n.textAutoResize=p.height===undefined?'HEIGHT':'NONE';
    }
    if (fresh && n.type==='TEXT' && p.width===undefined && p.height===undefined) n.textAutoResize='WIDTH_AND_HEIGHT';
    if (p.textAutoResize!==undefined) n.textAutoResize=p.textAutoResize;
    if (p.arcData!==undefined) n.arcData=p.arcData;
    for (const key of ['pointCount','innerRadius','strokeJoin','strokeCap','strokeAlign','dashPattern',
      'constraints','blendMode','cornerSmoothing','visible']) {
      if (p[key]!==undefined) n[key]=p[key];
    }
    if (v.fills && !v.fillStyle) n.fills=v.fills;
    if (v.effects) n.effects=v.effects;
    if (v.strokes) n.strokes=v.strokes;
    if (p.strokeWidth!==undefined) n.strokeWeight=p.strokeWidth;
    if (Array.isArray(p.radius)) {
      n.topLeftRadius=p.radius[0]; n.topRightRadius=p.radius[1];
      n.bottomRightRadius=p.radius[2]; n.bottomLeftRadius=p.radius[3];
    } else if (p.radius!==undefined) n.cornerRadius=p.radius;
    if (p.opacity!==undefined) n.opacity=p.opacity;
    if (p.rotation!==undefined) n.rotation=p.rotation;
    if (p.x!==undefined) n.x=p.x;
    if (p.y!==undefined) n.y=p.y;
  }
  check(tool==='create' || tool==='append' || tool==='update','Unknown tool');
  const target=tool==='create'?null:await resolve();
  if (target) writable(target,tool==='update');
  if (tool==='append') check(['FRAME','COMPONENT','SECTION','GROUP'].includes(target.type),'Append requires a frame, section, group or component');
  const spec = plan(tool==='update'?a.props:a.spec,tool==='update'?target:null,0);
  await Promise.all([resolveReferences(target),resolveStyles('fillStyle'),resolveStyles('textStyle')]);
  const parent=tool==='update'?target.parent:target;
  validateLayout(spec,parent && parent.layoutMode,tool==='update'?target:null,parent && parent.type);
  await Promise.all(fonts.map(function(f){return figma.loadFontAsync(f);}));
  guard();
  if (target) writable(target,tool==='update');
  for (const v of references) trustedMaster(v.component,target);
  const created=[];
  function build(v,parent) {
    const n=v.type==='INSTANCE'?v.component.createInstance():figma[factories[v.type]]();
    created.push(n);
    if (parent) parent.appendChild(n);
    n.setPluginData(tag,n.id);
    apply(n,v,true);
    if (v.type==='INSTANCE') overrideTargets(n,v,false);
    for (const child of v.children) build(child,n);
    sizeNode(n,v.p);
    return n;
  }
  let touched=false;
  try {
    makeStyles();
    if (tool==='update') {
      touched=true;
      if (spec.overrides && spec.overrides.length) overrideTargets(target,spec,false);
      apply(target,spec,false);
      if (styled.length) await bindStyles(target);
      sizeNode(target,spec.p);
      return brief(target);
    }
    const nodes=page.children.slice();
    const n=build(spec,target);
    if (styled.length) await bindStyles(target);
    writable(n,true);
    check(mine(n) && n.parent.id===(target||page).id,'New layer moved during creation');
    if (!target && a.spec.x===undefined) {
      n.x=nodes.reduce(function(right,k){
        const bounds=k.absoluteBoundingBox;
        return Math.max(right,bounds?bounds.x+bounds.width+160:k.x+k.width+160);
      },0);
    }
    const r=brief(n);
    r.count=created.length;
    r.children=created.slice(1).map(brief);
    return r;
  } catch(e) {
    // Never roll back other users' work or issue further writes after pause / expiry.
    guard();
    if (touched) {
      if (figma.commitUndo) figma.commitUndo();
      throw Error('Update may be partial. Inspect or undo in Figma. '+String(e.message||e));
    }
    const ids=new Set(created.filter(function(n){return !n.removed;}).map(function(n){return n.id;}));
    for (let i=created.length-1;i>=0;i--) {
      const n=created[i];
      if (n.removed || n.locked || !onPage(n)) continue;
      if (n.parent.id!==page.id && (!target || n.parent.id!==target.id) && !ids.has(n.parent.id)) continue;
      if (n.type!=='INSTANCE' && 'children' in n && n.children.length) continue;
      try {n.remove();} catch (ignored) {}
    }
    for (const style of createdStyles) {try {resources(); style.remove();} catch (ignored) {}}

    throw e;
  }
}
// Permit isolated Node tests without executing the UI entry point.
if (typeof module!=='undefined' && module.exports) module.exports=operate;
