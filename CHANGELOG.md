# Changelog

## [4.13.0](https://github.com/onecli/node-sdk/compare/v4.12.0...v4.13.0) (2026-12-24)


### Features

* type the answers of a call kept for approval ([#91](https://github.com/onecli/node-sdk/issues/91)) ([3fe415c](https://github.com/onecli/node-sdk/commit/3fe415c96782fcfe7bbbd4bbc434eff209bfb982))

## [4.12.0](https://github.com/onecli/node-sdk/compare/v4.11.0...v4.12.0) (2026-12-24)


### Features

* orgMcpApps, a vault's mcpUrl and sessions a chat app started ([#92](https://github.com/onecli/node-sdk/issues/92)) ([abd62af](https://github.com/onecli/node-sdk/commit/abd62afb21b1fdf5da502f51da774a5791dd7a4e))

## [4.11.0](https://github.com/onecli/node-sdk/compare/v4.10.0...v4.11.0) (2026-12-22)


### Features

* name the gateway's unclear_path_refused error ([#89](https://github.com/onecli/node-sdk/issues/89)) ([6bbfded](https://github.com/onecli/node-sdk/commit/6bbfded75c19d5573fef9f317c1ed8819f9af880))

## [4.10.0](https://github.com/onecli/node-sdk/compare/v4.9.0...v4.10.0) (2026-12-20)


### Features

* sign-up by whose computer, requestService and one url on gateway errors ([#86](https://github.com/onecli/node-sdk/issues/86)) ([ffac173](https://github.com/onecli/node-sdk/commit/ffac173ce498c653ee5e45bbfe5f93dbab910335))

## [4.9.0](https://github.com/onecli/node-sdk/compare/v4.8.0...v4.9.0) (2026-12-18)


### Features

* keys read their value from a password manager source ([#83](https://github.com/onecli/node-sdk/issues/83)) ([3623bda](https://github.com/onecli/node-sdk/commit/3623bda268322a1e0d01ae8425f9f0d539230254))

## [4.8.0](https://github.com/onecli/node-sdk/compare/v4.7.0...v4.8.0) (2026-12-16)


### Features

* git and gh in the session env, and check with serviceId ([#81](https://github.com/onecli/node-sdk/issues/81)) ([2f83c36](https://github.com/onecli/node-sdk/commit/2f83c36bff63c6063efe70142fe65c56214fb44e))

## [4.7.0](https://github.com/onecli/node-sdk/compare/v4.6.0...v4.7.0) (2026-12-13)


### Features

* match the API description (vault colour, no session confirmation) ([#78](https://github.com/onecli/node-sdk/issues/78)) ([c896974](https://github.com/onecli/node-sdk/commit/c89697428ed4f3e2acd6ed35971e4126271e1b82))

## [4.6.0](https://github.com/onecli/node-sdk/compare/v4.5.0...v4.6.0) (2026-12-10)


### Features

* remove access requests ([#76](https://github.com/onecli/node-sdk/issues/76)) ([434bcde](https://github.com/onecli/node-sdk/commit/434bcde184ba05f44c977b93ea8b20cc5483807d))

## [4.5.0](https://github.com/onecli/node-sdk/compare/v4.4.0...v4.5.0) (2026-12-10)


### Features

* machines replace identities, and device keys ([#74](https://github.com/onecli/node-sdk/issues/74)) ([7ccdd11](https://github.com/onecli/node-sdk/commit/7ccdd117f3e4b9f4ff3c94e259ef3cc57d966f21))

## [4.4.0](https://github.com/onecli/node-sdk/compare/v4.3.0...v4.4.0) (2026-12-10)


### Features

* identities and auth keys, and an identity part ([#71](https://github.com/onecli/node-sdk/issues/71)) ([ddf8146](https://github.com/onecli/node-sdk/commit/ddf8146c03a6ed6022c360d5a663ac30b8ab9eb8))

## [4.3.0](https://github.com/onecli/node-sdk/compare/v4.2.0...v4.3.0) (2026-12-09)


### Features

* services and agent sessions replace items and agents ([#69](https://github.com/onecli/node-sdk/issues/69)) ([8d3dd1f](https://github.com/onecli/node-sdk/commit/8d3dd1fafa18de2c4c420030d698584452991ab6))

## [4.2.0](https://github.com/onecli/node-sdk/compare/v4.1.0...v4.2.0) (2026-12-07)


### Features

* **agents:** sign up with no key, and a sandbox for a credential you hold ([#67](https://github.com/onecli/node-sdk/issues/67)) ([14b11fd](https://github.com/onecli/node-sdk/commit/14b11fd7b825e3a68db0c45c7846b3a2926aac39))

## [4.1.0](https://github.com/onecli/node-sdk/compare/v4.0.0...v4.1.0) (2026-12-03)


### Features

* **agents:** agents for a sandbox, safe retries, a vault by name ([#63](https://github.com/onecli/node-sdk/issues/63)) ([08ce5ad](https://github.com/onecli/node-sdk/commit/08ce5adea7bda9f65f465189aa6a1caf5c2c5b1a))

## [4.0.0](https://github.com/onecli/node-sdk/compare/v3.1.0...v4.0.0) (2026-11-29)


### ⚠ BREAKING CHANGES

* the 3.x methods on OneCLI are gone. The /v1 calls OneCLI 3.0 keeps are under onecli.v1 (getContainerConfig, applyContainerConfig, getGatewaySkill, listAgents, ensureAgent), all deprecated. Grants, effective credentials, organization rules, policy, connections and apps, provisionProject and configureManualApproval are removed, as their routes are. ensureAgent no longer creates an agent: use agents.create.

### Features

* SDK 4.0, an owner part and an agent part on /v2 ([#60](https://github.com/onecli/node-sdk/issues/60)) ([3547fe3](https://github.com/onecli/node-sdk/commit/3547fe3e54ec8c113e25eed808c3359a0ae8598b))

## [3.1.0](https://github.com/onecli/node-sdk/compare/v3.0.0...v3.1.0) (2026-07-29)


### Features

* agent grants, the gateway error protocol, and grant summaries ([#56](https://github.com/onecli/node-sdk/issues/56)) ([17c511e](https://github.com/onecli/node-sdk/commit/17c511efcf1515b218e17b0fb3a56837d5dfed33))

## [3.0.0](https://github.com/onecli/node-sdk/compare/v2.8.0...v3.0.0) (2026-07-25)


### ⚠ BREAKING CHANGES

* org.listRules, org.getRule, org.createRule, org.updateRule and org.deleteRule are removed along with the OrgRule* and *OrgRuleInput types. Use the *PolicyRule methods to author rules and org.getEffectiveAppPermissions to read what they permit.

### Features

* retire the legacy org rules API, expose the policy reflections ([#54](https://github.com/onecli/node-sdk/issues/54)) ([25596d7](https://github.com/onecli/node-sdk/commit/25596d7e66a5d1b95940fd199ac1dc93fa771fea))

## [2.8.0](https://github.com/onecli/node-sdk/compare/v2.7.0...v2.8.0) (2026-07-21)


### Features

* add organization policy rule methods ([#52](https://github.com/onecli/node-sdk/issues/52)) ([7843b08](https://github.com/onecli/node-sdk/commit/7843b08031a704dd28a22bfef0176d67378e56cb))

## [2.7.0](https://github.com/onecli/node-sdk/compare/v2.6.0...v2.7.0) (2026-07-06)


### Features

* org-scoped manual approval handler (onecli.org.configureManualApproval) ([#49](https://github.com/onecli/node-sdk/issues/49)) ([62f09cb](https://github.com/onecli/node-sdk/commit/62f09cbbf3ce3caf6c3667d85105d1eb3b6a8016))

## [2.6.0](https://github.com/onecli/node-sdk/compare/v2.5.0...v2.6.0) (2026-07-05)


### Features

* mark OrgRule endpoint fields optional for app-permission rules ([#47](https://github.com/onecli/node-sdk/issues/47)) ([411ff24](https://github.com/onecli/node-sdk/commit/411ff248ebe33681ca54e32cd15af09ee6ca36c2))

## [2.5.0](https://github.com/onecli/node-sdk/compare/v2.4.0...v2.5.0) (2026-07-04)


### Features

* add organization-scoped org sub-client (connections, rules, connect) ([#45](https://github.com/onecli/node-sdk/issues/45)) ([a057ec8](https://github.com/onecli/node-sdk/commit/a057ec820be6c9d12862325433d3add3e52f258d))

## [2.4.0](https://github.com/onecli/node-sdk/compare/v2.3.0...v2.4.0) (2026-06-24)


### Features

* add structured summary to manual-approval requests ([#43](https://github.com/onecli/node-sdk/issues/43)) ([ac95a43](https://github.com/onecli/node-sdk/commit/ac95a439409b1eef4d2a9f6eacaf72610da247ca))

## [2.3.0](https://github.com/onecli/node-sdk/compare/v2.2.1...v2.3.0) (2026-06-14)


### Features

* add listAgents and make ensureAgent idempotent at the agent cap ([#41](https://github.com/onecli/node-sdk/issues/41)) ([74dbae8](https://github.com/onecli/node-sdk/commit/74dbae8df8bcf31ac1bccf6104758a8c3151ec16)), closes [#40](https://github.com/onecli/node-sdk/issues/40)

## [2.2.1](https://github.com/onecli/node-sdk/compare/v2.2.0...v2.2.1) (2026-06-04)


### Bug Fixes

* throw on 4xx in applyContainerConfig instead of failing silently ([#38](https://github.com/onecli/node-sdk/issues/38)) ([564b49f](https://github.com/onecli/node-sdk/commit/564b49f585ae3d4a7c2bf1cd8002d33be4a7f085))

## [2.2.0](https://github.com/onecli/node-sdk/compare/v2.1.0...v2.2.0) (2026-06-02)


### Features

* support credential stubs in container config ([#36](https://github.com/onecli/node-sdk/issues/36)) ([3087ebd](https://github.com/onecli/node-sdk/commit/3087ebd43428505f4d12b7b4c048a7e646f6d21c))

## [2.1.0](https://github.com/onecli/node-sdk/compare/v2.0.0...v2.1.0) (2026-05-24)


### Features

* add parentIdentifier to CreateAgentInput ([#35](https://github.com/onecli/node-sdk/issues/35)) ([02252dd](https://github.com/onecli/node-sdk/commit/02252dd23ae08558f3759568dc88a4541109c277))


### Bug Fixes

* align README with SDK docs ([#33](https://github.com/onecli/node-sdk/issues/33)) ([0a22421](https://github.com/onecli/node-sdk/commit/0a224210b1bad3daa3f6a8520b7dc793acc281b3))

## [2.0.0](https://github.com/onecli/node-sdk/compare/v1.0.0...v2.0.0) (2026-05-19)


### ⚠ BREAKING CHANGES

* migrate API prefix from /api to /v1 and default to api.onecli.sh ([#31](https://github.com/onecli/node-sdk/issues/31))

### Features

* migrate API prefix from /api to /v1 and default to api.onecli.sh ([#31](https://github.com/onecli/node-sdk/issues/31)) ([34184c3](https://github.com/onecli/node-sdk/commit/34184c357b584627bd3cf70c6e23a50a7363453c))

## [1.0.0](https://github.com/onecli/node-sdk/compare/v0.5.0...v1.0.0) (2026-05-11)


### ⚠ BREAKING CHANGES

* add org API key support and rename provisionUser to provisionProject ([#30](https://github.com/onecli/node-sdk/issues/30))

### Features

* add org API key support and rename provisionUser to provisionProject ([#30](https://github.com/onecli/node-sdk/issues/30)) ([ff5825b](https://github.com/onecli/node-sdk/commit/ff5825bb48df91099cb9f0bb014e9fcd6c7690fd))


### Bug Fixes

* isolate CA tests by mocking tmpdir with a unique temp directory ([#28](https://github.com/onecli/node-sdk/issues/28)) ([26fa588](https://github.com/onecli/node-sdk/commit/26fa588882e69edbb546ad81524d32796cf26788))

## [0.5.0](https://github.com/onecli/node-sdk/compare/v0.4.0...v0.5.0) (2026-05-07)


### Features

* add getGatewaySkill method to Node SDK ([#26](https://github.com/onecli/node-sdk/issues/26)) ([efa14af](https://github.com/onecli/node-sdk/commit/efa14afdd36711e1b73d86ba99efda89d16a4964))

## [0.4.0](https://github.com/onecli/node-sdk/compare/v0.3.1...v0.4.0) (2026-05-05)


### Features

* add provisionUser method to SDK ([#23](https://github.com/onecli/node-sdk/issues/23)) ([fe0c09d](https://github.com/onecli/node-sdk/commit/fe0c09d01bea6e5731a031a29b4946a422f796c8))

## [0.3.1](https://github.com/onecli/node-sdk/compare/v0.3.0...v0.3.1) (2026-04-10)


### Bug Fixes

* include agent identifier in approval metadata as externalId ([#19](https://github.com/onecli/node-sdk/issues/19)) ([f3ff938](https://github.com/onecli/node-sdk/commit/f3ff938e73f43a09274c693ebcd5c76e3009e511))

## [0.3.0](https://github.com/onecli/node-sdk/compare/v0.2.0...v0.3.0) (2026-04-09)


### Features

* add manual approval policy action for gateway requests ([#17](https://github.com/onecli/node-sdk/issues/17)) ([3356d0e](https://github.com/onecli/node-sdk/commit/3356d0e22ee688a87f502056944e6d27e7ac517e))

## [0.2.0](https://github.com/onecli/node-sdk/compare/v0.1.6...v0.2.0) (2026-03-23)


### Features

* add ensureAgent method for idempotent agent creation ([#14](https://github.com/onecli/node-sdk/issues/14)) ([eeb8ac4](https://github.com/onecli/node-sdk/commit/eeb8ac4935a33ccbcf525c1a7d1516b709ab85b0))

## [0.1.6](https://github.com/onecli/node-sdk/compare/v0.1.5...v0.1.6) (2026-03-18)


### Bug Fixes

* pass agent parameter to container config endpoint ([#12](https://github.com/onecli/node-sdk/issues/12)) ([5549294](https://github.com/onecli/node-sdk/commit/5549294e0595edb90b03b9b6b7dfaf7d90c0fd7e))

## [0.1.5](https://github.com/onecli/node-sdk/compare/v0.1.4...v0.1.5) (2026-03-17)


### Bug Fixes

* make apiKey optional and add createAgent method ([#10](https://github.com/onecli/node-sdk/issues/10)) ([b8a3137](https://github.com/onecli/node-sdk/commit/b8a3137779a7084f954a4cfedaca1ec15cc85aa7))

## [0.1.4](https://github.com/onecli/node-sdk/compare/v0.1.3...v0.1.4) (2026-03-11)


### Bug Fixes

* package ([#8](https://github.com/onecli/node-sdk/issues/8)) ([949f67c](https://github.com/onecli/node-sdk/commit/949f67c40c3dbeecc05a47e4d19fea51839358fa))

## [0.1.3](https://github.com/onecli/node-sdk/compare/v0.1.2...v0.1.3) (2026-03-11)


### Bug Fixes

* remove standalone ([#6](https://github.com/onecli/node-sdk/issues/6)) ([3a6c077](https://github.com/onecli/node-sdk/commit/3a6c077e348cb027179209780ecaf1f5e633f24b))

## [0.1.2](https://github.com/onecli/node-sdk/compare/v0.1.1...v0.1.2) (2026-03-11)


### Bug Fixes

* tests, pnpm ([#4](https://github.com/onecli/node-sdk/issues/4)) ([3a1ff7f](https://github.com/onecli/node-sdk/commit/3a1ff7f677199606238b53fed76c2e835d2eb815))

## [0.1.1](https://github.com/onecli/node-sdk/compare/v0.1.0...v0.1.1) (2026-03-11)


### Bug Fixes

* node sdk ([#1](https://github.com/onecli/node-sdk/issues/1)) ([f9349fd](https://github.com/onecli/node-sdk/commit/f9349fd527d58b45e153671360d08fcd11d7d10b))
