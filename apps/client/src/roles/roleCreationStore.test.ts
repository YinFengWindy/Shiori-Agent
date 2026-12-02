import assert from "node:assert/strict";
import { test } from "node:test";
import { createRoleCreationStore } from "./roleCreationStore";
import { deferred, roleHarness, testRole, testHost, testResource, testCardPreview } from "./roleTestHarness";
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

function avatarHost(discardAttachments: (ids: string[]) => Promise<void>) {
    let serial = 0;
    return testHost({
        selectFiles: async () => [{ id: "selection", name: "avatar.png", size: 1, mime_type: "image/png", previewUrl: null }],
        prepareFile: async (_selection, context) => ({ attachment_id: `avatar-${++serial}`, resource: testResource(), purpose: context.purpose, expires_at: "later" }),
        discardAttachments,
    });
}

test("completed creation retains its target on cleanup failure and retires only a matching successful handoff", async () => {
    const { services, next } = roleHarness();
    let fails = true;
    const owner = createRoleCreationStore(services, avatarHost(async () => { if (fails) throw new Error("cleanup offline"); }));
    await owner.pickAvatar();
    owner.updateForm(form => ({ ...form, name: "Joye", profile: { character: { behavior_rules: "rules" } } }));
    const target = owner.getSnapshot().targetId, work = owner.submit(), call = await next("roles.create");
    call.ok({ role: testRole(target) });
    assert.equal((await work)?.id, target);
    assert.equal(await owner.completeHandoff("other-target"), false);
    assert.equal(await owner.completeHandoff(target), false);
    assert.equal(owner.getSnapshot().status, "created");
    assert.equal(owner.getSnapshot().createdRole?.id, target);
    assert.match(owner.getSnapshot().error, /cleanup offline/);
    fails = false;
    assert.equal(await owner.completeHandoff(target), true);
    assert.equal(owner.getSnapshot().status, "editing");
    assert.notEqual(owner.getSnapshot().targetId, target);
    owner.updateForm(form => ({ ...form, name: "next draft" }));
    assert.equal(await owner.completeHandoff(target), false);
    assert.equal(owner.getSnapshot().form.name, "next draft");
});

test("a reset awaiting import cancellation or file discard cannot clear a new scope's draft or attachments", async () => {
    const { services, next } = roleHarness(), discarded: string[][] = [];
    const paused = deferred<void>(), entered = deferred<void>();
    let pause = false;
    const owner = createRoleCreationStore(services, avatarHost(async ids => {
        discarded.push(ids);
        if (pause) { entered.resolve(); await paused.promise; }
    }));
    const preparing = owner.previewRoleCard(), preview = await next("roles.cardImport.preview");
    preview.ok(testCardPreview());
    await preparing;
    const resetting = owner.reset(), cancellation = await next("roles.cardImport.cancel");
    services.resources.clear();
    owner.revoke();
    await owner.pickAvatar();
    owner.updateForm(form => ({ ...form, name: "new scope" }));
    cancellation.ok({ cancelled: true });
    assert.equal(await resetting, false);
    assert.equal(owner.getSnapshot().form.name, "new scope");
    assert.equal(owner.getSnapshot().form.avatarSource, "avatar-2");
    assert.deepEqual(discarded, []);
    pause = true;
    const secondReset = owner.reset();
    await entered.promise;
    services.resources.clear();
    owner.revoke();
    await owner.pickAvatar();
    owner.updateForm(form => ({ ...form, name: "third scope" }));
    paused.resolve();
    assert.equal(await secondReset, false);
    assert.equal(owner.getSnapshot().form.name, "third scope");
    assert.equal(owner.getSnapshot().form.avatarSource, "avatar-3");
    assert.deepEqual(discarded, [["avatar-2"]]);
    assert.equal(owner.getSnapshot().error, "");
});

test("a created role's late cleanup failure cannot report or return into a new draft", async () => {
    const { services, next } = roleHarness(), cleanup = deferred<void>(), entered = deferred<void>();
    const owner = createRoleCreationStore(services, avatarHost(async () => { entered.resolve(); await cleanup.promise; }));
    await owner.pickAvatar();
    owner.updateForm(form => ({ ...form, name: "first", profile: { character: { behavior_rules: "rules" } } }));
    const target = owner.getSnapshot().targetId, work = owner.submit(), call = await next("roles.create");
    call.ok({ role: testRole(target) });
    await entered.promise;
    services.resources.clear();
    owner.revoke();
    owner.updateForm(form => ({ ...form, name: "new draft" }));
    cleanup.reject(new Error("old scope cleanup failed"));
    assert.equal(await work, null);
    assert.equal(owner.getSnapshot().form.name, "new draft");
    assert.equal(owner.getSnapshot().status, "editing");
    assert.equal(owner.getSnapshot().error, "");
    assert.equal(owner.getSnapshot().createdRole, null);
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

test("clearing an earlier avatar preserves a replacement selected while cleanup waits and submits that replacement", async () => {
    const { services, next } = roleHarness(), cleanup = deferred<void>(), entered = deferred<void>();
    let discards = 0;
    const owner = createRoleCreationStore(services, avatarHost(async () => {
        if (++discards === 1) {
            entered.resolve();
            await cleanup.promise;
        }
    }));
    await owner.pickAvatar();
    const clearing = owner.clearAvatar();
    await entered.promise;
    assert.equal(await owner.pickAvatar(), true);
    assert.equal(owner.getSnapshot().form.avatarSource, "avatar-2");
    cleanup.resolve();
    assert.equal(await clearing, true);
    assert.equal(owner.getSnapshot().form.avatarSource, "avatar-2");
    owner.updateForm(form => ({ ...form, name: "Joye", profile: { character: { behavior_rules: "rules" } } }));
    const creating = owner.submit(), request = await next("roles.create");
    assert.equal(request.payload.avatar_attachment_id, "avatar-2");
    request.ok({ role: testRole(owner.getSnapshot().targetId) });
    assert.equal((await creating)?.id, owner.getSnapshot().targetId);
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
