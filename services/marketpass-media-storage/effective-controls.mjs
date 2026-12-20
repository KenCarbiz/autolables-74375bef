// Non-production policy reference; server-derived input only.
export function effectiveMediaControls({platform,rooftop,entitlement,condition,channel,budget}={}){
 const deny=reason=>({prepare:false,paid:false,deliver:false,geographic:false,seasonal:false,reason});
 const keys=["enabled","preparation","paid_generation","geographic","seasonal","marketpass","customer_room","website_inventory","inventory_feed","my_domain_inventory","marketing","used_enhancement","representative_used","cpo"];
 const pk=["enabled","preparation","paid_generation","delivery"];
 const id=v=>typeof v==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
 const revision=v=>typeof v==="string"&&/^(0|[1-9][0-9]{0,18})$/.test(v);
 const flags=(x,ks)=>x&&ks.every(k=>typeof x[k]==="boolean");
 if(!flags(platform,pk)||!flags(rooftop,keys)||!revision(platform.revision)||!revision(rooftop.revision)||!id(rooftop.tenant)||!id(rooftop.store))return deny("unverified-controls");
 if((!platform.enabled&&pk.slice(1).some(k=>platform[k]))||(platform.paid_generation&&!platform.preparation)||(!rooftop.enabled&&keys.slice(1).some(k=>rooftop[k]))||(rooftop.paid_generation&&!rooftop.preparation)||(rooftop.seasonal&&(!rooftop.geographic||!rooftop.preparation)))return deny("invalid-controls");
 if(!platform.enabled||!rooftop.enabled)return deny("disabled");
 if(!entitlement||entitlement.current!==true||entitlement.subscribed!==true||entitlement.tenant!==rooftop.tenant||entitlement.store!==rooftop.store)return deny("entitlement-required");
 const map={"marketpass":"marketpass","customer-room":"customer_room","website-vdp":"website_inventory","website-srp":"website_inventory","inventory-feed":"inventory_feed","my-domain-inventory":"my_domain_inventory","website-marketing":"marketing","my-domain-marketing":"marketing","social":"marketing"};
 if(!Object.prototype.hasOwnProperty.call(map,channel)||!["new","used","cpo"].includes(condition))return deny("invalid-scope");
 if(!rooftop[map[channel]])return deny("channel-disabled");
 if(condition==="cpo"&&!rooftop.cpo)return deny("cpo-disabled");
 if(condition!=="new"&&!rooftop.used_enhancement&&!rooftop.representative_used)return deny("used-disabled");
 const prepare=platform.preparation&&rooftop.preparation;
 const paid=prepare&&platform.paid_generation&&rooftop.paid_generation&&!!(budget&&budget.current===true&&budget.enabled===true&&budget.frozen===false&&budget.tenant===rooftop.tenant&&budget.store===rooftop.store);
 return {prepare,paid,deliver:platform.delivery,geographic:rooftop.geographic,seasonal:prepare&&rooftop.geographic&&rooftop.seasonal,actualEnhancement:condition!=="new"&&rooftop.used_enhancement,representative:condition!=="new"&&rooftop.representative_used,revision:[platform.revision,rooftop.revision],reason:"controls-resolved"};
}
