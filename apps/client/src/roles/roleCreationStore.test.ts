import assert from "node:assert/strict";
import { test } from "node:test";
import { createRoleCreationStore } from "./roleCreationStore";
import { roleHarness, testRole, testHost, testResource, testCardPreview } from "./roleTestHarness";
test("an unknown create retains its identity and reconciles instead of creating again", async () => {
    const { services, next, pending } = roleHarness(), owner = createRoleCreationStore(services, testHost());
    owner.updateForm(form => ({ ...form, name: "Joye", systemPrompt: "rules", profile: { character: { behavior_rules: "rules" } } }));
    const target = owner.getSnapshot().targetId, work = owner.submit(), call = await next("roles.create");
    call.reject(new Error("connection lost after commit"));
    assert.equal(await work, null);
    assert.equal(owner.getSnapshot().status, "unknown");
    assert.equal(await owner.reset(),false);
    assert.match(owner.getSnapshot().error,/当前操作/);
    const retry = owner.submit(), read = await next("roles.list");
    const role = testRole(target);
    read.ok({ roles: [role] });
    assert.equal((await retry)?.id, target);
    assert.equal(owner.getSnapshot().status, "created");
    assert.equal(pending.some(item => item.method === "roles.create"), false);
    assert.equal((await owner.submit())?.id, target);
});
test("avatar cancellation or preparation failure preserves the current draft and explicit removal clears it", async () => {
    const { services } = roleHarness();
    let mode: "cancel" | "fail" | "selected" = "cancel";
    const host = testHost({ selectFiles: async () => mode === "cancel" ? [] : [{ id: "selection", name: "avatar.png", size: 1, mime_type: "image/png", previewUrl: null }], prepareFile: async () => { if (mode === "fail")
            throw new Error("avatar preparation failed"); return { attachment_id: "new-avatar", resource: testResource(), purpose: "role_asset", expires_at: "later" }; } });
    const owner = createRoleCreationStore(services, host);
    owner.updateForm(form => ({ ...form, avatarSource: "old-avatar" }));
    await owner.pickAvatar();
    assert.equal(owner.getSnapshot().form.avatarSource, "old-avatar");
    mode = "fail";
    await owner.pickAvatar();
    assert.equal(owner.getSnapshot().form.avatarSource, "old-avatar");
    assert.match(owner.getSnapshot().error, /preparation failed/);
    mode = "selected";
    await owner.pickAvatar();
    assert.equal(owner.getSnapshot().form.avatarSource, "new-avatar");
    await owner.clearAvatar();
    assert.equal(owner.getSnapshot().form.avatarSource, "");
});
test("failed import cancellation keeps its token and upload until cleanup succeeds", async () => {
    const { services, next } = roleHarness(), discarded: string[][] = [];
    const owner = createRoleCreationStore(services, testHost({ selectFiles: async () => [{ id: "selection", name: "role.charx", size: 1, mime_type: "application/zip", previewUrl: null }], prepareFile: async () => ({ attachment_id: "card-upload", resource: testResource(), purpose: "role_card", expires_at: "later" }), discardAttachments: async (ids) => { discarded.push(ids); } }));
    const preparing = owner.previewRoleCard(), preview = await next("roles.cardImport.preview");
    preview.ok(testCardPreview());
    await preparing;
    const cancellation = owner.cancelRoleCardImport(), first = await next("roles.cardImport.cancel");
    first.reject(new Error("offline"));
    assert.equal(await cancellation,false);
    assert.match(owner.getSnapshot().error,/offline/);
    assert.equal(owner.getSnapshot().imported.preview?.import_id, "preview");
    assert.equal(discarded.length, 0);
    const retry = owner.cancelRoleCardImport(), second = await next("roles.cardImport.cancel");
    second.ok({ cancelled: true });
    await retry;
    assert.deepEqual(discarded, [["card-upload"]]);
    assert.equal(owner.getSnapshot().imported.preview, null);
});

test("lost preview reply retries the same upload and unknown cancellation does not need to parse it again",async()=>{
 const {services,next}=roleHarness();let selections=0;
 const owner=createRoleCreationStore(services,testHost({selectFiles:async()=>{selections++;return [{id:"selection",name:"role.charx",size:1,mime_type:"application/zip",previewUrl:null}];},prepareFile:async()=>({attachment_id:"original-upload",resource:testResource(),purpose:"role_card",expires_at:"later"})}));
 const first=owner.previewRoleCard(),lost=await next("roles.cardImport.preview");lost.reject(new Error("reply lost"));await first;
 const retry=owner.previewRoleCard(),same=await next("roles.cardImport.preview");assert.equal(same.payload.attachment_id,"original-upload");assert.equal(selections,1);same.reject(new Error("reply lost again"));await retry;
 const cancel=owner.cancelRoleCardImport(),cleanup=await next("roles.cardImport.cancel");assert.deepEqual(cleanup.payload,{attachment_id:"original-upload"});cleanup.ok({cancelled:true});assert.equal(await cancel,true);assert.equal(owner.getSnapshot().imported.source,"");
});
