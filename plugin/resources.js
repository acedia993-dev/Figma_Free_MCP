// File-local resources. Never import from or publish to a team library.
async function manageResources(tool, a, ctx) {
  const {check, guard, hex} = ctx;
  const tag = 'ffMcpCreatedId';
  const variables = figma.variables;
  const styleTypes = ['PAINT','TEXT','EFFECT','GRID'];
  const variableTypes = ['COLOR','FLOAT','BOOLEAN','STRING'];
  const own = (obj,key) => Object.prototype.hasOwnProperty.call(obj,key);
  const mine = obj => !!obj.getPluginData && obj.getPluginData(tag) === obj.id;
  function record(value, fields) {
    check(value && typeof value === 'object' && !Array.isArray(value),'Object required');
    for (const key of Object.keys(value)) check(fields.includes(key),'Unexpected field: ' + key);
  }
  function number(v, min, max, fallback) {
    if (v === undefined) v = fallback;
    check(Number.isFinite(v) && v >= min && v <= max,'Number outside ' + min + '…' + max);
    return v;
  }
  function integer(v, min, max, fallback) {
    v = number(v,min,max,fallback);
    check(Number.isInteger(v),'Expected an integer');
    return v;
  }
  function label(v) {
    check(typeof v === 'string' && v.length <= 240 && v.trim() && v.trim() === v &&
      !/[\x00-\x1f\x7f]/.test(v), 'Expected a non-empty name or ID, up to 240 characters');
    return v;
  }
  function local(obj) {
    check(obj && !obj.remote && !obj.removed && !obj.isExtension,'Expected a local resource in this file');
    return obj;
  }
  function write(obj) {
    guard();
    check(canUseResources(),'Enable styles and variables in FF_MCP');
    if (obj) check(mine(local(obj)) || canEditExisting(),'Enable editing existing resources in FF_MCP');
  }
  function mark(obj) {
    obj.setPluginData(tag,obj.id);
    return obj;
  }
  async function lookup(kind,id) {
    label(id);
    const obj = kind === 'styles' ? await figma.getStyleByIdAsync(id) :
      kind === 'variables' ? await variables.getVariableByIdAsync(id) :
      await variables.getVariableCollectionByIdAsync(id);
    guard();
    check(local(obj).id === id,'Resource ID mismatch');
    if (kind === 'styles') check(styleTypes.includes(obj.type),'Unsupported style type');
    return obj;
  }
  function mode(collection,id) {
    check(collection.modes.some(m => m.modeId === id),'Mode is outside the collection');
    return id;
  }
  function describe(kind,obj,details) {
    if (kind === 'fonts') return {family:obj.fontName.family, style:obj.fontName.style};
    const out = {id:obj.id,name:obj.name.slice(0,240),createdByBridge:mine(obj)};
    if (kind === 'collections') {
      out.defaultModeId = obj.defaultModeId;
      out.modes = obj.modes.map(m => ({modeId:m.modeId,name:m.name.slice(0,240)}));
      out.variableCount = obj.variableIds.length;
    } else if (kind === 'variables') {
      out.variableType = obj.resolvedType;
      out.collectionId = obj.variableCollectionId;
      if (details) {
        out.valuesByMode = {};
        const values = obj.valuesByMode;
        for (const id of Object.keys(values)) {
          const v = values[id];
          if (typeof v === 'string' && v.length > 4096) out.truncated = true;
          out.valuesByMode[id] = typeof v === 'string' ? v.slice(0,4096) : v;
        }
      }
    } else {
      out.styleType = obj.type;
      if (details) {
        if (obj.type === 'TEXT') {
          out.data = {fontName:obj.fontName, fontSize:obj.fontSize, lineHeight:obj.lineHeight,
            letterSpacing:obj.letterSpacing,paragraphSpacing:obj.paragraphSpacing,
            paragraphIndent:obj.paragraphIndent,textCase:obj.textCase,textDecoration:obj.textDecoration};
        } else {
          const field = obj.type === 'PAINT' ? 'paints' : obj.type === 'EFFECT' ? 'effects' : 'layoutGrids';
          const list = obj[field];
          out.data = {};
          out.data[field] = list.slice(0,16);
          if (list.length > 16) out.truncated = true;
        }
      }
    }
    return out;
  }
  async function catalog() {
    record(a,['session','kind','id','query','limit','offset']);
    const kind = a.kind === undefined ? 'styles' : a.kind;
    check(['styles','variables','collections','fonts'].includes(kind),'Unknown catalog kind');
    if (a.id !== undefined) {
      check(kind !== 'fonts','Use query for fonts');
      const item = await lookup(kind,a.id);
      guard();
      return describe(kind,item,true);
    }
    const limit = integer(a.limit,1,100,50), offset = integer(a.offset,0,10000000,0);
    const query = a.query === undefined ? '' : a.query;
    check(typeof query === 'string' && query.length <= 240,'Invalid search term');
    const term = query.toLowerCase();
    let rows;
    if (kind === 'styles') {
      const groups = await Promise.all([figma.getLocalPaintStylesAsync(),figma.getLocalTextStylesAsync(),
        figma.getLocalEffectStylesAsync(),figma.getLocalGridStylesAsync()]);
      rows = [].concat.apply([],groups);
    } else if (kind === 'variables') rows = await variables.getLocalVariablesAsync();
    else if (kind === 'collections') rows = await variables.getLocalVariableCollectionsAsync();
    else rows = await figma.listAvailableFontsAsync();
    guard();
    const filtered = rows.filter(obj => {
      if (obj.remote || obj.isExtension) return false;
      const name = kind === 'fonts' ? obj.fontName.family+' '+obj.fontName.style : obj.name;
      return name.toLowerCase().includes(term);
    });
    const items = filtered.slice(offset,offset+limit).map(obj => describe(kind,obj,false));
    const next = offset + items.length;
    return {kind,total:filtered.length,items,nextOffset:next < filtered.length ? next : null};
  }
  function grid(g) {
    const square = g && g.pattern === 'GRID';
    record(g, ['pattern','sectionSize','visible','color'].concat(square ? [] : ['count','gutterSize','offset','alignment']));
    const out = {pattern:g.pattern};
    if (g.visible !== undefined) {
      check(typeof g.visible === 'boolean','Invalid grid visibility');
      out.visible = g.visible;
    }
    if (g.color !== undefined) out.color = hex(g.color);
    if (!square) {
      check(['ROWS','COLUMNS'].includes(g.pattern),'Invalid grid pattern');
      out.alignment = g.alignment === undefined ? 'STRETCH' : g.alignment;
      check(['MIN','MAX','CENTER','STRETCH'].includes(out.alignment),'Invalid grid alignment');
      out.count = integer(g.count,1,1000);
      out.gutterSize = number(g.gutterSize,0,5000,0);
      if (out.alignment !== 'CENTER') out.offset = number(g.offset,-5000,5000,0);
    }
    if (square || out.alignment !== 'STRETCH') out.sectionSize = number(g.sectionSize,0.01,5000);
    return out;
  }
  function styleData(type,data,old) {
    if (type !== 'TEXT') {
      const key = type === 'PAINT' ? 'paints' : type === 'GRID' ? 'layoutGrids' : 'effects';
      record(data,[key]);
      const array = data[key], out = {};
      check(Array.isArray(array) && array.length >= 1 && array.length <= 12, 'Expected 1–12 entries in ' + key);
      out[key] = array.map(type === 'PAINT' ? resourcePaint : type === 'GRID' ? grid : resourceEffect);
      return out;
    }
    record(data,['fontFamily','fontStyle','fontSize','lineHeight','letterSpacing','paragraphSpacing','paragraphIndent','textCase','textDecoration']);
    const out = {};
    if (!old || data.fontFamily !== undefined || data.fontStyle !== undefined) {
      const base = old ? old.fontName : {family:'Inter',style:'Regular'};
      out.fontName = {family:data.fontFamily === undefined ? base.family : label(data.fontFamily),
        style:data.fontStyle === undefined ? base.style : label(data.fontStyle)};
    }
    if (!old || data.fontSize !== undefined) out.fontSize = number(data.fontSize,1,1000,16);
    if (data.lineHeight !== undefined) out.lineHeight = data.lineHeight === 'AUTO' ? {unit:'AUTO'} :
      {unit:'PIXELS',value:number(data.lineHeight,1,5000)};
    if (data.letterSpacing !== undefined) out.letterSpacing = {unit:'PIXELS',value:number(data.letterSpacing,-1000,1000)};
    if (data.paragraphSpacing !== undefined) out.paragraphSpacing = number(data.paragraphSpacing,0,5000);
    if (data.paragraphIndent !== undefined) out.paragraphIndent = number(data.paragraphIndent,0,5000);
    if (data.textCase !== undefined) {
      check(['ORIGINAL','UPPER','LOWER','TITLE','SMALL_CAPS','SMALL_CAPS_FORCED'].includes(data.textCase),'Bad text case');
      out.textCase = data.textCase;
    }
    if (data.textDecoration !== undefined) {
      check(['NONE','UNDERLINE','STRIKETHROUGH'].includes(data.textDecoration),'Bad text decoration');
      out.textDecoration = data.textDecoration;
    }
    return out;
  }
  async function editStyle() {
    const old = a.id === undefined ? null : await lookup('styles',a.id);
    write(old);
    const type = a.styleType === undefined && old ? old.type : a.styleType;
    check(styleTypes.includes(type) && (!old || old.type === type),'Style type mismatch');
    if (a.name !== undefined || !old) label(a.name);
    const updates = old && a.data === undefined ? {} : styleData(type,a.data,old);
    if (a.name !== undefined) updates.name = a.name;
    check(Object.keys(updates).length,'Missing style changes');
    if (type === 'TEXT') {
      await figma.loadFontAsync(updates.fontName || old.fontName);
      write(old);
    }
    const obj = old || mark(type === 'PAINT' ? figma.createPaintStyle() :
      type === 'TEXT' ? figma.createTextStyle() : type === 'GRID' ? figma.createGridStyle() : figma.createEffectStyle());
    // Write only known fields. The Figma side receives one synchronous mutation block.
    for (const k of Object.keys(updates)) obj[k] = updates[k];
    return describe('styles',obj,true);
  }
  async function literal(type,value,old) {
    if (value && typeof value === 'object') {
      record(value,['aliasId']);
      const alias = await lookup('variables',value.aliasId);
      guard();
      check(alias.resolvedType === type,'Alias type mismatch');
      // Check every reachable mode before introducing an edge in the alias graph.
      const todo = [alias], seen = new Set();
      while (todo.length) {
        const target = todo.pop();
        check(!old || target.id !== old.id,'Cyclic variable alias');
        if (seen.has(target.id)) continue;
        seen.add(target.id);
        check(seen.size <= 128,'Alias chain too large');
        const values = target.valuesByMode;
        for (const k of Object.keys(values)) {
          const ref = values[k];
          if (ref && ref.type === 'VARIABLE_ALIAS' && !seen.has(ref.id)) {
            todo.push(await lookup('variables',ref.id));
            guard();
          }
        }
      }
      return variables.createVariableAlias(alias);
    }
    if (type === 'COLOR') return hex(value);
    if (type === 'FLOAT') return number(value,-10000000,10000000);
    check(type === 'BOOLEAN' ? typeof value === 'boolean' : typeof value === 'string' && value.length <= 20000,
      'Incorrect variable value type');
    return value;
  }
  async function editVariable() {
    const old = a.id === undefined ? null : await lookup('variables',a.id);
    write(old);
    const type = old && a.variableType === undefined ? old.resolvedType : a.variableType;
    check(variableTypes.includes(type) && (!old || old.resolvedType === type),'Variable type mismatch');
    const cid = old && a.collectionId === undefined ? old.variableCollectionId : a.collectionId;
    check(!old || old.variableCollectionId === cid,'Variable is outside the collection');
    if (a.name !== undefined || !old) label(a.name);
    check(a.name !== undefined || a.value !== undefined,'Missing variable changes');
    check(a.value !== undefined || a.modeId === undefined,'Mode needs a value');
    const collection = await lookup('collections',cid);
    write(collection);
    const value = a.value === undefined ? undefined : await literal(type,a.value,old);
    write(collection);
    write(old);
    const modeId = mode(collection,a.modeId === undefined ? collection.defaultModeId : a.modeId);
    const obj = old || mark(variables.createVariable(a.name,collection,type));
    if (value !== undefined) obj.setValueForMode(modeId,value);
    if (old && a.name !== undefined) obj.name = a.name;
    return describe('variables',obj,true);
  }
  async function loadFonts(n,font) {
    const list = font ? [font] : [];
    if (n.type === 'TEXT') {
      if (n.fontName === figma.mixed) list.push.apply(list,n.getRangeAllFontNames(0,n.characters.length));
      else list.push(n.fontName);
    }
    check(list.length <= 48,'Too many font variants');
    await Promise.all(list.map(f => figma.loadFontAsync(f)));
    guard();
  }
  function nodeWrite(n) {
    write();
    ctx.writable(n);
  }
  async function applyStyle(n) {
    const slots = {fill:['PAINT','setFillStyleIdAsync'],stroke:['PAINT','setStrokeStyleIdAsync'],
      grid:['GRID','setGridStyleIdAsync'],effect:['EFFECT','setEffectStyleIdAsync'],text:['TEXT','setTextStyleIdAsync']};
    check(typeof a.field === 'string' && own(slots,a.field),'Unknown style field');
    const slot = slots[a.field];
    const obj = await lookup('styles',a.styleId);
    nodeWrite(n);
    check(obj.type === slot[0] && typeof n[slot[1]] === 'function','Incompatible style or layer');
    if (obj.type === 'TEXT') await loadFonts(n,obj.fontName);
    nodeWrite(n);
    await n[slot[1]](local(obj).id);
    nodeWrite(n);
    return {id:n.id,field:a.field,styleId:obj.id};
  }
  async function bind(n) {
    const field = a.field;
    const colors = ['fill','stroke'];
    const floats = ('width height minWidth minHeight maxWidth maxHeight opacity itemSpacing counterAxisSpacing ' +
      'gridRowGap gridColumnGap paddingLeft paddingRight paddingTop paddingBottom strokeWeight strokeLeftWeight ' +
      'strokeRightWeight strokeTopWeight strokeBottomWeight cornerRadius topLeftRadius topRightRadius ' +
      'bottomLeftRadius bottomRightRadius').split(' ');
    const text = ['fontFamily','fontStyle','fontSize','fontWeight','letterSpacing','lineHeight','paragraphSpacing','paragraphIndent','characters'];
    const variable = await lookup('variables',a.variableId);
    nodeWrite(n);
    const type = colors.includes(field) ? 'COLOR' : field === 'visible' ? 'BOOLEAN' :
      ['fontFamily','fontStyle','characters'].includes(field) ? 'STRING' : 'FLOAT';
    check(variable.resolvedType === type,'Incompatible variable type');
    if (colors.includes(field)) {
      const key = field === 'fill' ? 'fills' : 'strokes';
      const paints = n[key];
      check(Array.isArray(paints),'Missing or mixed paints');
      const index = integer(a.index,0,paints.length-1,0);
      check(paints[index].type === 'SOLID','A solid paint is required');
      const result = paints.slice();
      result[index] = variables.setBoundVariableForPaint(paints[index],'color',variable);
      nodeWrite(n);
      n[key] = result;
    } else {
      check(a.index === undefined,'Index is for fill or stroke only');
      if (text.includes(field)) {
        check(n.type === 'TEXT','Requires a text layer');
        await loadFonts(n);
      } else check((floats.includes(field) || field === 'visible') && field in n,'Unsupported binding');
      nodeWrite(n);
      n.setBoundVariable(field,local(variable));
    }
    return {id:n.id,field:field,variableId:variable.id,index:a.index};
  }

  guard();
  if (tool === 'catalog') return catalog();
  check(tool === 'resource','Invalid resource tool');
  write();
  const inputs = {
    style:['id','styleType','name','data'], applyStyle:['id','field','styleId'],
    collection:['id','name'],mode:['collectionId','name','modeId'],
    variable:['id','collectionId','name','variableType','value','modeId'],
    bind:['id','field','variableId','index'],setMode:['id','collectionId','modeId']
  };
  check(typeof a.action === 'string' && own(inputs,a.action),'Unknown resource action');
  record(a,['session','action'].concat(inputs[a.action]));
  if (a.action === 'style') return editStyle();
  if (a.action === 'variable') return editVariable();
  if (a.action === 'collection') {
    const name = label(a.name);
    const old = a.id === undefined ? null : await lookup('collections',a.id);
    write(old);
    const obj = old || mark(variables.createVariableCollection(name));
    if (old) obj.name = name;
    return describe('collections',obj,true);
  }
  if (a.action === 'mode') {
    const name = label(a.name);
    const obj = await lookup('collections',a.collectionId);
    write(obj);
    const modeId = a.modeId === undefined ? obj.addMode(name) : mode(obj,a.modeId);
    if (a.modeId !== undefined) obj.renameMode(modeId,name);
    return {collectionId:obj.id,modeId:modeId,name:name};
  }
  const n = await ctx.node(label(a.id));
  nodeWrite(n);
  if (a.action === 'applyStyle') return applyStyle(n);
  if (a.action === 'bind') return bind(n);
  const collection = await lookup('collections',a.collectionId);
  nodeWrite(n);
  n.setExplicitVariableModeForCollection(collection,mode(collection,a.modeId));
  return {id:n.id,collectionId:collection.id,modeId:a.modeId};
}
