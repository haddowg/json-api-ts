# Changelog

## [1.40.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.39.0...json-api-mcp-v1.40.0) (2026-12-23)


### Features

* **mcp:** read generator contract 56 ([815f82a](https://github.com/haddowg/json-api-ts/commit/815f82aeb952152223cc496c01f8591615453db3))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.36.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.36.0

## [1.39.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.38.0...json-api-mcp-v1.39.0) (2026-12-20)


### Features

* **mcp:** add relationship add and remove tools ([#288](https://github.com/haddowg/json-api-ts/issues/288)) ([fe84b25](https://github.com/haddowg/json-api-ts/commit/fe84b250bfb89f8fc6ae623efa0e64a3c95c8954))
* **mcp:** read generator contract 55 ([a869a8c](https://github.com/haddowg/json-api-ts/commit/a869a8cee2075c5fd6ba828952353498b7048520))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @haddowg/json-api-client bumped to 1.37.0
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.35.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.35.0

## [1.38.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.37.0...json-api-mcp-v1.38.0) (2026-12-16)


### Features

* **mcp:** read generator contract 54 and its clear-only to-ones ([bd91115](https://github.com/haddowg/json-api-ts/commit/bd91115781be6e0399bfd546357654fc80a22930))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @haddowg/json-api-client bumped to 1.36.0
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.34.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.34.0

## [1.37.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.36.2...json-api-mcp-v1.37.0) (2026-12-14)


### Features

* **mcp:** read generator contract 52 ([5c0a070](https://github.com/haddowg/json-api-ts/commit/5c0a0709f6bb82fa19ca50821346a83e24bea946))
* **mcp:** read generator contract 53 ([3c85369](https://github.com/haddowg/json-api-ts/commit/3c85369590372c1407f6d8663ca26b48e15e7314))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @haddowg/json-api-client bumped to 1.35.0
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.33.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.33.0

## [1.36.2](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.36.1...json-api-mcp-v1.36.2) (2026-12-11)


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @haddowg/json-api-client bumped to 1.34.2
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.32.2
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.32.2

## [1.36.1](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.36.0...json-api-mcp-v1.36.1) (2026-12-10)


### Bug Fixes

* **mcp:** offer include and fields on actions that return a resource ([d4ce15f](https://github.com/haddowg/json-api-ts/commit/d4ce15fd573b53a9129c19c75ba964091ff19d22))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @haddowg/json-api-client bumped to 1.34.1
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.32.1
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.32.1

## [1.36.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.35.0...json-api-mcp-v1.36.0) (2026-12-08)


### Features

* **mcp:** read generator contract 51 and to-ones that are never null ([f7d3220](https://github.com/haddowg/json-api-ts/commit/f7d32207c0e75b3c21a7110c0b00fb762d5016f3))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @haddowg/json-api-client bumped to 1.34.0
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.32.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.32.0

## [1.35.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.34.0...json-api-mcp-v1.35.0) (2026-12-02)


### Features

* **mcp:** read a relation with no related endpoint through a linkage tool; the linkage tools in a model 1.35 generates need json-api-mcp 1.35 or later at runtime ([6f1932b](https://github.com/haddowg/json-api-ts/commit/6f1932b8fe43b63f61d29eb78bb486fa895a6a34))
* **mcp:** read generator contract 50 and to-manys that always render data ([fcfa212](https://github.com/haddowg/json-api-ts/commit/fcfa212aeedd1a1be26409016d5534b739def6a6))


### Bug Fixes

* **mcp:** describe a relation as included only where an include path names it ([9fbe884](https://github.com/haddowg/json-api-ts/commit/9fbe88433f3195467299e235b1a720f7a353f481))
* **mcp:** point a relation its resource never renders to the tool that reads it, from the x-mcp parentLinkage mark ([1261e53](https://github.com/haddowg/json-api-ts/commit/1261e53ada46c58a1394b51f0fc39452b9f7033b))
* **mcp:** take no pivot for a relation whose write pivot takes no member ([bee47cc](https://github.com/haddowg/json-api-ts/commit/bee47cc6b338c846cf6933a589f2de00f1126fdf))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @haddowg/json-api-client bumped to 1.33.1
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.31.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.31.0

## [1.34.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.33.1...json-api-mcp-v1.34.0) (2026-12-01)


### Features

* **mcp:** read generator contract 49 and narrowed enum references ([2f98ed8](https://github.com/haddowg/json-api-ts/commit/2f98ed8def3331a5ccb0ac1118ca6013398c158e))


### Bug Fixes

* **mcp:** describe not and object oneOf constraints in tool inputs ([676d846](https://github.com/haddowg/json-api-ts/commit/676d8463d38a238b1d58c5d4e76230e3f5cb6e0a))
* **mcp:** keep keywords beside an enum reference without losing its cases ([facecb4](https://github.com/haddowg/json-api-ts/commit/facecb4ef9e10e58cc0b6551a49dac8afaf753b0))
* **mcp:** require resourceMeta when the write requires data.meta ([6bef809](https://github.com/haddowg/json-api-ts/commit/6bef809b8164f0e12007ac8bf066f411c3961acb))
* **mcp:** state every combined constraint in tool inputs ([99e210b](https://github.com/haddowg/json-api-ts/commit/99e210bce833b38b9835bec3323f567a475b7693))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @haddowg/json-api-client bumped to 1.33.0
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.30.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.30.0

## [1.33.1](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.33.0...json-api-mcp-v1.33.1) (2026-11-29)


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @haddowg/json-api-client bumped to 1.32.0
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.29.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.29.0

## [1.33.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.32.0...json-api-mcp-v1.33.0) (2026-11-28)


### Features

* **mcp:** read generator contract 48 ([feac383](https://github.com/haddowg/json-api-ts/commit/feac3830d9b0f49f46926ffa44525c22b9b19f8d))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @haddowg/json-api-client bumped to 1.31.0
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.28.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.28.0

## [1.32.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.31.0...json-api-mcp-v1.32.0) (2026-11-24)


### Features

* **mcp:** read generator contract 47 and an open location type ([3af646f](https://github.com/haddowg/json-api-ts/commit/3af646f3ace28770758b159c43e84d48a96e3a45))


### Bug Fixes

* **mcp:** say an octet-stream location type isn't known in advance ([259f8b3](https://github.com/haddowg/json-api-ts/commit/259f8b36f7c4dab7f225f32d73bcbbe317f17768))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.27.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.27.0

## [1.31.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.30.1...json-api-mcp-v1.31.0) (2026-11-24)


### Features

* **mcp:** read generator contract 46 and required write relationships ([dff01e4](https://github.com/haddowg/json-api-ts/commit/dff01e4d5a0e23779fca4cfda31e6e8a81d07f8e))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @haddowg/json-api-client bumped to 1.30.0
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.26.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.26.0

## [1.30.1](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.30.0...json-api-mcp-v1.30.1) (2026-11-23)


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @haddowg/json-api-client bumped to 1.29.0
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.25.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.25.0

## [1.30.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.29.0...json-api-mcp-v1.30.0) (2026-11-23)


### Features

* **mcp:** read generator contract 45 and date formats on filter values ([16b0692](https://github.com/haddowg/json-api-ts/commit/16b06926635f1525cea2e2b19f4ae103b08f5c37))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.24.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.24.0

## [1.29.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.28.1...json-api-mcp-v1.29.0) (2026-11-23)


### Features

* **mcp:** read generator contract 44 and closed range filters ([b6e376c](https://github.com/haddowg/json-api-ts/commit/b6e376cd85ef56c3f586efc90509c69206b1ef0b))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.23.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.23.0

## [1.28.1](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.28.0...json-api-mcp-v1.28.1) (2026-11-21)


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @haddowg/json-api-client bumped to 1.28.0
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.22.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.22.0

## [1.28.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.27.1...json-api-mcp-v1.28.0) (2026-11-20)


### Features

* **mcp:** describe nested key paths and loosen their output ([4dfb111](https://github.com/haddowg/json-api-ts/commit/4dfb111431cab7367fc3228ac0103f5006b72351))
* **mcp:** describe paths through a list and loosen their items in the output ([efcb49e](https://github.com/haddowg/json-api-ts/commit/efcb49e3850064f149a7ceecf3a8c880334f7f7c))
* **mcp:** describe the selectable keys of a union and keep its variants apart in the output ([bd1b71e](https://github.com/haddowg/json-api-ts/commit/bd1b71ea7939bcaa20fb6c13255b9fdecf038a7c))
* **mcp:** read generator contract 42 and describe single-key fields ([f378ea1](https://github.com/haddowg/json-api-ts/commit/f378ea1ddad9093bdba537c32d1efa71f3fe91bc))
* **mcp:** read generator contract 43 and take declared request meta ([ea17426](https://github.com/haddowg/json-api-ts/commit/ea174268f7c8cb682cf4ffd92d9199df4c4e4dbe))


### Bug Fixes

* **mcp:** describe a one-of as a union wherever it appears ([#203](https://github.com/haddowg/json-api-ts/issues/203)) ([d44e846](https://github.com/haddowg/json-api-ts/commit/d44e8466531de3a22c4c2cadc948cbc0d24ef863))
* **mcp:** return an accepted job beside the meta its 202 document carries ([#197](https://github.com/haddowg/json-api-ts/issues/197)) ([abdd40d](https://github.com/haddowg/json-api-ts/commit/abdd40d4ea35c1ca850c1656b0228b826bbee1a7))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @haddowg/json-api-client bumped to 1.27.0
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.21.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.21.0

## [1.27.1](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.27.0...json-api-mcp-v1.27.1) (2026-11-18)


### Bug Fixes

* **mcp:** keep an x-mcp description as written beside declared meta ([ea57ec3](https://github.com/haddowg/json-api-ts/commit/ea57ec372fee463b498f9d016d7369052823fc1c))

## [1.27.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.26.0...json-api-mcp-v1.27.0) (2026-11-18)


### Features

* **mcp:** read generator contract 41 and type declared document meta ([9be0b1c](https://github.com/haddowg/json-api-ts/commit/9be0b1cf4cf25ddf7ecc75ed4318ac0ea7a8e2b9))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @haddowg/json-api-client bumped to 1.26.0
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.20.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.20.0

## [1.26.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.25.1...json-api-mcp-v1.26.0) (2026-11-16)


### Features

* **mcp:** say an included to-many is its first page ([00f43f3](https://github.com/haddowg/json-api-ts/commit/00f43f309495a0d665e848001d74823615eccf83))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @haddowg/json-api-client bumped to 1.25.0
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.19.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.19.0

## [1.25.1](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.25.0...json-api-mcp-v1.25.1) (2026-11-16)


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @haddowg/json-api-client bumped to 1.24.0
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.18.1
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.18.1

## [1.25.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.24.0...json-api-mcp-v1.25.0) (2026-11-16)


### Features

* **mcp:** read generator contract 40 and serve singleton tools ([1152642](https://github.com/haddowg/json-api-ts/commit/1152642ef2dd021cc576533090b1c3a6b734bebc))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @haddowg/json-api-client bumped to 1.23.0
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.18.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.18.0

## [1.24.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.23.0...json-api-mcp-v1.24.0) (2026-11-13)


### Features

* **mcp:** read generator contract 39 ([48127b7](https://github.com/haddowg/json-api-ts/commit/48127b7699e7e6235d9665a0709a37f2577bff0e))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.17.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.17.0

## [1.23.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.22.0...json-api-mcp-v1.23.0) (2026-11-13)


### Features

* **mcp:** read generator contract 38 ([050b21e](https://github.com/haddowg/json-api-ts/commit/050b21e829643a95b2bac0cca8e9402f8ce33d57))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.16.1
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.16.1

## [1.22.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.21.0...json-api-mcp-v1.22.0) (2026-11-13)


### Features

* **mcp:** read generator contract 37 ([f7fc55e](https://github.com/haddowg/json-api-ts/commit/f7fc55e1d137a25b4d9e74002e9ea5eae8ecaa98))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @haddowg/json-api-client bumped to 1.22.0
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.16.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.16.0

## [1.21.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.20.0...json-api-mcp-v1.21.0) (2026-11-12)


### Features

* **mcp:** read generator contract 36 ([bd878f5](https://github.com/haddowg/json-api-ts/commit/bd878f5b11f6e9e33c5d67cf4af99c6308c902a8))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.15.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.15.0

## [1.20.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.19.3...json-api-mcp-v1.20.0) (2026-11-12)


### Features

* **mcp:** read generator contract 35 ([c964ee2](https://github.com/haddowg/json-api-ts/commit/c964ee27ed6d797b3f81232f8d72fe325a5bea07))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @haddowg/json-api-client bumped to 1.21.0
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.14.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.14.0

## [1.19.3](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.19.2...json-api-mcp-v1.19.3) (2026-11-12)


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @haddowg/json-api-client bumped to 1.20.0
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.13.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.13.0

## [1.19.2](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.19.1...json-api-mcp-v1.19.2) (2026-11-12)


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @haddowg/json-api-client bumped to 1.19.0
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.12.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.12.0

## [1.19.1](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.19.0...json-api-mcp-v1.19.1) (2026-11-12)


### Bug Fixes

* **mcp:** say a filter left null still takes its default ([0052f7b](https://github.com/haddowg/json-api-ts/commit/0052f7bf9f9ef2edd7827fd56844b7c546fb1de3))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.11.1
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.11.1

## [1.19.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.18.1...json-api-mcp-v1.19.0) (2026-11-12)


### Features

* **mcp:** read generator contract 34 ([664a873](https://github.com/haddowg/json-api-ts/commit/664a873ff3963a93aae21cfe689f83cd75e3c7ab))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.11.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.11.0

## [1.18.1](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.18.0...json-api-mcp-v1.18.1) (2026-11-11)


### Bug Fixes

* **mcp:** return the job of a write the server accepts for later ([5f8d6ac](https://github.com/haddowg/json-api-ts/commit/5f8d6ace232ae82aa100cb455688c5b537df0e5d))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @haddowg/json-api-client bumped to 1.18.0
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.10.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.10.0

## [1.18.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.17.1...json-api-mcp-v1.18.0) (2026-11-11)


### Features

* **mcp:** mark the generated model as not for hand editing ([#154](https://github.com/haddowg/json-api-ts/issues/154)) ([a9051bf](https://github.com/haddowg/json-api-ts/commit/a9051bf310c3fe94dfd4bfda0a629ee5d109ef42))

## [1.17.1](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.17.0...json-api-mcp-v1.17.1) (2026-11-11)


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @haddowg/json-api-client bumped to 1.17.0
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.9.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.9.0

## [1.17.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.16.0...json-api-mcp-v1.17.0) (2026-11-10)


### Features

* **mcp:** read generator contract 33 ([fc0ecf4](https://github.com/haddowg/json-api-ts/commit/fc0ecf417e079e5e3e3fe072bc989b092e1af85c))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.8.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.8.0

## [1.16.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.15.0...json-api-mcp-v1.16.0) (2026-11-10)


### Features

* **mcp:** read generator contract 32 ([d7d4f4f](https://github.com/haddowg/json-api-ts/commit/d7d4f4fcda9430b78ea44a978019858a0bf95ba4))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.7.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.7.0

## [1.15.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.14.0...json-api-mcp-v1.15.0) (2026-11-10)


### Features

* **mcp:** read generator contract 31 ([ba11f10](https://github.com/haddowg/json-api-ts/commit/ba11f1034e11d2041f6482180db9c3f78ae00a3f))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.6.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.6.0

## [1.14.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.13.1...json-api-mcp-v1.14.0) (2026-11-10)


### Features

* **mcp:** read generator contract 30 ([f6e363c](https://github.com/haddowg/json-api-ts/commit/f6e363c04d6da38f85ce46aabed9a30bc67b3bee))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @haddowg/json-api-client bumped to 1.16.0
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.5.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.5.0

## [1.13.1](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.13.0...json-api-mcp-v1.13.1) (2026-11-09)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.4.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.4.0

## [1.13.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.12.1...json-api-mcp-v1.13.0) (2026-11-09)


### Features

* **mcp:** accept list filters and filter families ([e7fe969](https://github.com/haddowg/json-api-ts/commit/e7fe9694e2794977bf1a1f0b278c2f235701fd6b))
* **mcp:** read generator contract 28 ([8a9c915](https://github.com/haddowg/json-api-ts/commit/8a9c915dbe9fa622152ad82778f0c3c1f0d6bfab))
* **mcp:** take open objects as JSON text ([e402593](https://github.com/haddowg/json-api-ts/commit/e4025935d20c78e097abbbac97ab86fa7231f865))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @haddowg/json-api-client bumped to 1.15.0
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.3.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.3.0

## [1.12.1](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.12.0...json-api-mcp-v1.12.1) (2026-11-09)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.2.1
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.2.1

## [1.12.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.11.0...json-api-mcp-v1.12.0) (2026-11-08)


### Features

* **mcp:** read generator contract 26 ([e6f88b4](https://github.com/haddowg/json-api-ts/commit/e6f88b4e9cc0de9a894590070f9761d0d58a2b7c))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.2.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.2.0

## [1.11.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.10.0...json-api-mcp-v1.11.0) (2026-11-08)


### Features

* **mcp:** accept filters on collection action tools ([8d19abe](https://github.com/haddowg/json-api-ts/commit/8d19abe4a08fc4d80e7836083f56fa8c33c5fb07))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @haddowg/json-api-client bumped to 1.14.0
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.1.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.1.0

## [1.10.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.9.0...json-api-mcp-v1.10.0) (2026-11-07)


### Features

* **mcp:** read generator contract 24 ([df94374](https://github.com/haddowg/json-api-ts/commit/df943745983fe98bcd76dae4dd3a4195e62d2603))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @haddowg/json-api-client bumped to 1.13.0
  * devDependencies
    * @haddowg/json-api-codegen bumped to 2.0.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 2.0.0

## [1.9.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.8.0...json-api-mcp-v1.9.0) (2026-11-07)


### Features

* **mcp:** accept contract 23 ([8c0b6a2](https://github.com/haddowg/json-api-ts/commit/8c0b6a2d81090f8f86bfd9e9e7a09ebcdc0bc35e))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @haddowg/json-api-codegen bumped to 1.19.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 1.19.0

## [1.8.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.7.0...json-api-mcp-v1.8.0) (2026-11-06)


### Features

* **mcp:** flag deprecated tools and inputs and accept contract 22 ([b4916e1](https://github.com/haddowg/json-api-ts/commit/b4916e198e7dfcf8538fedfeb19f7c955a8a0961))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @haddowg/json-api-client bumped to 1.12.0
  * devDependencies
    * @haddowg/json-api-codegen bumped to 1.18.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 1.18.0

## [1.7.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.6.1...json-api-mcp-v1.7.0) (2026-11-06)


### Features

* **mcp:** honour the x-mcp extension ([#119](https://github.com/haddowg/json-api-ts/issues/119)) ([587c1e0](https://github.com/haddowg/json-api-ts/commit/587c1e04bec0e646088303e4c0eab02ba33f30d4))

## [1.6.1](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.6.0...json-api-mcp-v1.6.1) (2026-11-03)


### Bug Fixes

* **mcp:** drop added nulls inside a discriminated union branch ([#117](https://github.com/haddowg/json-api-ts/issues/117)) ([c8f270d](https://github.com/haddowg/json-api-ts/commit/c8f270de9011d230c33dcdf6a13057cdfcf6bc47))

## [1.6.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.5.0...json-api-mcp-v1.6.0) (2026-11-03)


### Features

* **mcp:** accept contract 21 for structured list elements ([5fafadf](https://github.com/haddowg/json-api-ts/commit/5fafadfdafc0ac8eac14abf643fa6887baba09a9))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @haddowg/json-api-codegen bumped to 1.17.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 1.17.0

## [1.5.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.4.2...json-api-mcp-v1.5.0) (2026-11-03)


### Features

* **mcp:** offer sort family keys in list tool input ([bf52007](https://github.com/haddowg/json-api-ts/commit/bf520078bcd25b6a3b08d4115eaca1e69da40737))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @haddowg/json-api-client bumped to 1.11.0
  * devDependencies
    * @haddowg/json-api-codegen bumped to 1.16.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 1.16.0

## [1.4.2](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.4.1...json-api-mcp-v1.4.2) (2026-11-02)


### Bug Fixes

* **client:** require ajv 8.20.0 or later for response validation ([#111](https://github.com/haddowg/json-api-ts/issues/111)) ([cf22159](https://github.com/haddowg/json-api-ts/commit/cf221594883f11d5c39f60ce3d0437d1e4837ab8))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @haddowg/json-api-client bumped to 1.10.1
  * devDependencies
    * @haddowg/json-api-codegen bumped to 1.15.1
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 1.15.1

## [1.4.1](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.4.0...json-api-mcp-v1.4.1) (2026-11-02)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @haddowg/json-api-codegen bumped to 1.15.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 1.15.0

## [1.4.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.3.0...json-api-mcp-v1.4.0) (2026-10-31)


### Features

* **mcp:** read documents with discriminated unions and typed included ([538396c](https://github.com/haddowg/json-api-ts/commit/538396cf78bbfa335d321da88400a69f029154c0))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @haddowg/json-api-client bumped to 1.10.0
  * devDependencies
    * @haddowg/json-api-codegen bumped to 1.14.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 1.14.0

## [1.3.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.2.1...json-api-mcp-v1.3.0) (2026-10-30)


### Features

* **mcp:** wrap results in a data envelope and keep resource links ([#102](https://github.com/haddowg/json-api-ts/issues/102)) ([a1288a3](https://github.com/haddowg/json-api-ts/commit/a1288a33d5efea962f405acab2e1f819c608838a))

## [1.2.1](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.2.0...json-api-mcp-v1.2.1) (2026-10-28)


### Bug Fixes

* **mcp:** point the package homepage at its guide ([#100](https://github.com/haddowg/json-api-ts/issues/100)) ([9fea540](https://github.com/haddowg/json-api-ts/commit/9fea5408c7f16bf01f6eafbad251bf5013b67900))

## [1.2.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.1.0...json-api-mcp-v1.2.0) (2026-10-27)


### Features

* **mcp:** read contract 18 ([4b16037](https://github.com/haddowg/json-api-ts/commit/4b16037b0ee08be8dd99b5eae136b080ddcf7c0f))


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @haddowg/json-api-codegen bumped to 1.13.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 1.13.0

## [1.1.0](https://github.com/haddowg/json-api-ts/compare/json-api-mcp-v1.0.0...json-api-mcp-v1.1.0) (2026-10-27)


### Features

* **mcp:** cap tool include depth and store security once ([#94](https://github.com/haddowg/json-api-ts/issues/94)) ([28a4e40](https://github.com/haddowg/json-api-ts/commit/28a4e40b65373e4cb04cae42532be0b5371ff13a))
* **mcp:** read contract 17 and return the URL an action answers with ([4ce83a4](https://github.com/haddowg/json-api-ts/commit/4ce83a43f18b2e64c11192d82246abaf9c5bfbc9))


### Bug Fixes

* **mcp:** filter scopes only by credentials the caller can present ([#90](https://github.com/haddowg/json-api-ts/issues/90)) ([31dd290](https://github.com/haddowg/json-api-ts/commit/31dd2901898588ef164b5e1e509aeb3264dbb8e4))
* **mcp:** treat a null scope grant as no scopes granted ([#92](https://github.com/haddowg/json-api-ts/issues/92)) ([0b3a943](https://github.com/haddowg/json-api-ts/commit/0b3a943503557b10359a2f7d7a96c7d4d3050ab0))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @haddowg/json-api-client bumped to 1.9.0
  * devDependencies
    * @haddowg/json-api-codegen bumped to 1.12.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 1.12.0

## 1.0.0 (2026-10-27)


### Features

* **mcp:** build MCP tools from the OpenAPI document ([#83](https://github.com/haddowg/json-api-ts/issues/83)) ([70bce51](https://github.com/haddowg/json-api-ts/commit/70bce5148b9ee5255d0212039efe9665506a1046))
* **mcp:** read contract 16, carry scopes and key polymorphism on the flag ([296ea7a](https://github.com/haddowg/json-api-ts/commit/296ea7ae4ac473a6e2944b3ee64e6abb58571233))
* **mcp:** serve MCP tools from a model generated at build time ([#86](https://github.com/haddowg/json-api-ts/issues/86)) ([2233837](https://github.com/haddowg/json-api-ts/commit/2233837242c344ea5566ebf76425433debeb4778))


### Bug Fixes

* **mcp:** say a relationship in fields needs include to have a value ([#87](https://github.com/haddowg/json-api-ts/issues/87)) ([2141362](https://github.com/haddowg/json-api-ts/commit/21413628c1f93bde05403d2de4e2e9602a78a027))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @haddowg/json-api-client bumped to 1.8.0
  * devDependencies
    * @haddowg/json-api-codegen bumped to 1.11.0
  * peerDependencies
    * @haddowg/json-api-codegen bumped to 1.11.0
