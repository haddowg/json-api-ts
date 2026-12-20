# Changelog

## [1.37.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.36.0...json-api-client-v1.37.0) (2026-12-20)


### Features

* **client:** show a relation's write description in write inputs ([5e9eec2](https://github.com/haddowg/json-api-ts/commit/5e9eec266ef30e9ebd79b61a5294e36b3e11ef29))

## [1.36.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.35.0...json-api-client-v1.36.0) (2026-12-16)


### Features

* **client:** type relation writes and a to-one's set per write ([c294cdf](https://github.com/haddowg/json-api-ts/commit/c294cdf65f7e2522794a4c14896a0ec0ed463e62))

## [1.35.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.34.2...json-api-client-v1.35.0) (2026-12-14)


### Features

* **client:** refuse atomic operations on types the server leaves out of batches ([cf2250d](https://github.com/haddowg/json-api-ts/commit/cf2250d8a5ecd7bed26bf3f268bc0753a5fc7855))

## [1.34.2](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.34.1...json-api-client-v1.34.2) (2026-12-11)


### Bug Fixes

* **client:** take an action's include paths from its own list ([#277](https://github.com/haddowg/json-api-ts/issues/277)) ([7e6ae78](https://github.com/haddowg/json-api-ts/commit/7e6ae78668f813ff77540e5a89552f38e508ce8c))

## [1.34.1](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.34.0...json-api-client-v1.34.1) (2026-12-10)


### Bug Fixes

* **client:** negotiate the Countable profile for an action only when it counts ([82768de](https://github.com/haddowg/json-api-ts/commit/82768dee97b4cded07f0faf3633b1e21e495bbc4))
* **client:** send include and fields on actions that return a resource ([2f6aecc](https://github.com/haddowg/json-api-ts/commit/2f6aecc77f40c0a465ee8177646b6f47658106e5))
* **client:** take include, fields and withCount on an action call that waits ([30d12cd](https://github.com/haddowg/json-api-ts/commit/30d12cd0f1cf991adf3c48067cf469167b2f4152))

## [1.34.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.33.1...json-api-client-v1.34.0) (2026-12-08)


### Features

* **client:** type guaranteed to-ones and rendered identifier meta ([9c261af](https://github.com/haddowg/json-api-ts/commit/9c261afcb3d438de0278b21d0eead4da06345b0d))

## [1.33.1](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.33.0...json-api-client-v1.33.1) (2026-12-02)


### Bug Fixes

* **client:** type a to-many slot undefined unless the read can carry it ([40eb0f1](https://github.com/haddowg/json-api-ts/commit/40eb0f146f98309a62c35c89e4decca3300afcbc))
* **client:** type no $pivot for a write pivot that takes no member ([59303e6](https://github.com/haddowg/json-api-ts/commit/59303e6a63c1441d7a8a503c2fa9201e7fc41c3a))

## [1.33.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.32.0...json-api-client-v1.33.0) (2026-12-01)


### Features

* **client:** require $meta when a write's resource meta requires a member ([d9240f3](https://github.com/haddowg/json-api-ts/commit/d9240f30cd0e4a74d73b5cb5928425ac03401f84))

## [1.32.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.31.0...json-api-client-v1.32.0) (2026-11-29)


### Features

* **client:** build a materialised resource from plain data for tests ([f4af1e9](https://github.com/haddowg/json-api-ts/commit/f4af1e9dc127eb738437fd37f37a9314dfc4af1f))
* **client:** carry a client's type arguments on a type-only member ([0695859](https://github.com/haddowg/json-api-ts/commit/069585920222316dcbf9bfb79e5696d3f0fac27c))
* **client:** flatten read hovers; a non-tuple include hydrates none ([d283c33](https://github.com/haddowg/json-api-ts/commit/d283c330b8538719d777d6fd20c1c7f9dafe3dd8))
* **client:** read a back-reference's missed relations as linkage ([30478e3](https://github.com/haddowg/json-api-ts/commit/30478e309db1fa31929a376a36811a43117b7fd5))
* **client:** type a member's pivot by the name the read types give it ([c316ce9](https://github.com/haddowg/json-api-ts/commit/c316ce9c750a6ce31b3d147d247feda83babec94))
* **client:** type a resource's plain data for mocks and other libraries ([d763cb8](https://github.com/haddowg/json-api-ts/commit/d763cb8f2f1ca36e3b2badfa2d199601f62b8656))
* **client:** type the relations a nested include path hydrates ([#242](https://github.com/haddowg/json-api-ts/issues/242)) ([a59778d](https://github.com/haddowg/json-api-ts/commit/a59778d86ec4ae75a7fe621188f9509178988751))


### Bug Fixes

* **client:** answer $rel on a back-reference to the primary resource ([8198b51](https://github.com/haddowg/json-api-ts/commit/8198b5170d2c1a95a9b6634f0614da6d4ae31b9e))

## [1.31.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.30.0...json-api-client-v1.31.0) (2026-11-28)


### Features

* **client:** add fieldErrors() for showing write errors on a form ([#222](https://github.com/haddowg/json-api-ts/issues/222)) ([0f1f5e5](https://github.com/haddowg/json-api-ts/commit/0f1f5e5c1af1a3420cf0809821f6a0911bdab8e4))
* **client:** check write input against a schema before sending it ([#227](https://github.com/haddowg/json-api-ts/issues/227)) ([2fa1634](https://github.com/haddowg/json-api-ts/commit/2fa163477d78ef1e28a5b37119af106cf1b57a47))
* **client:** type a linkage pivot as present where the server renders it ([43b5653](https://github.com/haddowg/json-api-ts/commit/43b5653ff44c10e45e3886379ae5e05fd62be447))
* **client:** type a pending member's pivot apart from a confirmed one's ([d90112c](https://github.com/haddowg/json-api-ts/commit/d90112c420fe53499dfb2377c6f598977e40aec8))
* **client:** type a relation slot's $pivot from the relation's pivot fields ([97d1e2c](https://github.com/haddowg/json-api-ts/commit/97d1e2c34af804d947fb4f6e99d5920fa294e8d5))
* type each error code by the operation that raised it ([#223](https://github.com/haddowg/json-api-ts/issues/223)) ([833ce03](https://github.com/haddowg/json-api-ts/commit/833ce03b08966abdd32026db64faab9cd475e2f0))

## [1.30.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.29.0...json-api-client-v1.30.0) (2026-11-24)


### Features

* **client:** type a to-many that refuses an empty list as a non-empty tuple ([127884e](https://github.com/haddowg/json-api-ts/commit/127884e0920f919f468dc74ec1eb8056a6e0fa81))
* **client:** type required relations on create and update inputs ([a3b4147](https://github.com/haddowg/json-api-ts/commit/a3b4147163b8b8d1e9103602f844135e267a801f))

## [1.29.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.28.0...json-api-client-v1.29.0) (2026-11-23)


### Features

* **client:** add isMaterialised ([c28e4d3](https://github.com/haddowg/json-api-ts/commit/c28e4d3ec4f2fc728c2d28d82dfabb8e2ad6d3b9))
* **client:** add nextPageParams and prevPageParams ([3e2a362](https://github.com/haddowg/json-api-ts/commit/3e2a362d40e343544a1c5909467ce2a042148393))
* **client:** describe server-only and nullable attributes ([70c71da](https://github.com/haddowg/json-api-ts/commit/70c71dada627dcf1ee48e92e4d666aabb6e07950))
* **client:** describe the server's first error in JsonApiError's message ([6368af9](https://github.com/haddowg/json-api-ts/commit/6368af9d94ecf4ad47e4127020f408700e74d7dd))
* **client:** export the pivot types of a relation ([a4489ed](https://github.com/haddowg/json-api-ts/commit/a4489eddc4afab62c1b0dabe7a8d9e6e7fa69e9a))
* **client:** give lists pending entries for optimistic creates ([1e4ae00](https://github.com/haddowg/json-api-ts/commit/1e4ae0054bdf966bac21f747b03b880508eea009))
* **client:** let a cache layer mark and count materialised values ([ded634d](https://github.com/haddowg/json-api-ts/commit/ded634d1796442d44e7713d56932e8fe142eee9e))
* **client:** stamp each result with the start of its request ([b74dad8](https://github.com/haddowg/json-api-ts/commit/b74dad83b476599779e2e66c40a0784e4f8c771f))


### Bug Fixes

* **client:** read page params without iterating URLSearchParams ([1f1d2d3](https://github.com/haddowg/json-api-ts/commit/1f1d2d31308a5f1915211f7011a015addbb7e66c))

## [1.28.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.27.0...json-api-client-v1.28.0) (2026-11-21)


### Features

* **client:** type a list meta member as a list of its listed values ([3510281](https://github.com/haddowg/json-api-ts/commit/35102814ff16a72cbfaf54eb805190351ea8494b))
* **client:** type a meta member as one of the values the server lists ([0beb75b](https://github.com/haddowg/json-api-ts/commit/0beb75b3d88c809e0b0b70b156eb90f686874413))

## [1.27.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.26.0...json-api-client-v1.27.0) (2026-11-20)


### Features

* **client:** group a top-level meta error under $documentMeta ([#196](https://github.com/haddowg/json-api-ts/issues/196)) ([2fdc52c](https://github.com/haddowg/json-api-ts/commit/2fdc52cbfee4799945b2f2e18fffe3961aad650a))
* **client:** narrow a nested object a key path selects ([caa410b](https://github.com/haddowg/json-api-ts/commit/caa410b383f30372d2df05d794fe858501c6b5e9))
* **client:** narrow every item of a list a key path selects through * ([64848bd](https://github.com/haddowg/json-api-ts/commit/64848bd17734e6eb67f0afcab34af918ae8896ad))
* **client:** reach a relationship in an atomic batch through tx.rel ([7c2b218](https://github.com/haddowg/json-api-ts/commit/7c2b21843e5b4890842e8415d815b2456f411ae4))
* **client:** refuse a relation that takes no verb at tx.rel ([#201](https://github.com/haddowg/json-api-ts/issues/201)) ([a77d956](https://github.com/haddowg/json-api-ts/commit/a77d956fe772cdec316151cba22e2365792d6c89))
* **client:** select single keys of an attribute through fields ([1a1164a](https://github.com/haddowg/json-api-ts/commit/1a1164a42482acb75767f0b6a72216cc19492f8a))
* **client:** send and type declared request and resource object meta ([de1f7ca](https://github.com/haddowg/json-api-ts/commit/de1f7cad8998cfb6f0df0a98816feea2c6973975))
* **client:** type and validate a narrowed union and read a lone wildcard as the whole list ([c1f0c62](https://github.com/haddowg/json-api-ts/commit/c1f0c62c4493f1d75f72b0d07970d94cefc34c68))


### Bug Fixes

* **client:** validate a sparse read against what its fieldset selects ([#195](https://github.com/haddowg/json-api-ts/issues/195)) ([136be37](https://github.com/haddowg/json-api-ts/commit/136be37c454856578971ae338d3b52d7149e1cab))

## [1.26.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.25.0...json-api-client-v1.26.0) (2026-11-18)


### Features

* **client:** type the document meta a server declares ([583c805](https://github.com/haddowg/json-api-ts/commit/583c80567b8304fac92c2d9cf014f76d5326ec64))

## [1.25.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.24.0...json-api-client-v1.25.0) (2026-11-16)


### Features

* **client:** page through a to-many that renders its first page ([627a720](https://github.com/haddowg/json-api-ts/commit/627a72010f2ce7475c1c390296bc6c6b53d32fa5))

## [1.24.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.23.0...json-api-client-v1.24.0) (2026-11-16)


### Features

* **client:** take numbers and booleans in a list filter ([bfba258](https://github.com/haddowg/json-api-ts/commit/bfba258d5c06554bc4183f5912ba2966611eb185))

## [1.23.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.22.0...json-api-client-v1.23.0) (2026-11-16)


### Features

* **client:** reach singleton types without an id ([19ebeae](https://github.com/haddowg/json-api-ts/commit/19ebeae2f5cddcd0757efba4cc58360b5fb35236))

## [1.22.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.21.0...json-api-client-v1.22.0) (2026-11-13)


### Features

* **client:** type relatedQuery on every call the server offers it ([57270a3](https://github.com/haddowg/json-api-ts/commit/57270a388c80665488dfa94b46861d24e8ec1c2d))

## [1.21.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.20.0...json-api-client-v1.21.0) (2026-11-12)


### Features

* **client:** type withCount on get, create and update ([8d16b4a](https://github.com/haddowg/json-api-ts/commit/8d16b4ae26bd9bd39fab0c050df271847f22013e))

## [1.20.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.19.0...json-api-client-v1.20.0) (2026-11-12)


### Features

* **client:** type a relation read's filter as never when it takes none ([177a3e3](https://github.com/haddowg/json-api-ts/commit/177a3e3215d2222728cf990af9bac2655ab292c5))

## [1.19.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.18.0...json-api-client-v1.19.0) (2026-11-12)


### Features

* **client:** type sort as never on relation reads that take none ([6cfb4f2](https://github.com/haddowg/json-api-ts/commit/6cfb4f25ecee6fcdf728ea6fa0690aa782d6b592))

## [1.18.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.17.0...json-api-client-v1.18.0) (2026-11-11)


### Features

* **client:** type and poll writes the server accepts for later ([e4288dd](https://github.com/haddowg/json-api-ts/commit/e4288ddc597d889ec757c37e77ffef20989b0d7e))

## [1.17.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.16.0...json-api-client-v1.17.0) (2026-11-11)


### Features

* **client:** read relationship counts and send relationship queries ([f4c1050](https://github.com/haddowg/json-api-ts/commit/f4c1050dc5d11b1abc386c15ddf2da3467ae3f0d))

## [1.16.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.15.0...json-api-client-v1.16.0) (2026-11-10)


### Features

* **client:** narrow sort and filter on a relation's own reads ([3c84f41](https://github.com/haddowg/json-api-ts/commit/3c84f412ce0a4f5189565cb669414ea4ef3d096d))

## [1.15.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.14.0...json-api-client-v1.15.0) (2026-11-09)


### Features

* **client:** send list filters and type filter families ([9496960](https://github.com/haddowg/json-api-ts/commit/9496960a4d6199f730f6fd57d1accc7c1da93b9f))
* **client:** type the identifier meta a relation declares ([93eef84](https://github.com/haddowg/json-api-ts/commit/93eef8449f4118986161585d563949af3aa3f3ff))

## [1.14.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.13.0...json-api-client-v1.14.0) (2026-11-08)


### Features

* **client:** send filters on collection actions ([445b766](https://github.com/haddowg/json-api-ts/commit/445b7667c8c97177929e9e2835103295fe2753f9))

## [1.13.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.12.0...json-api-client-v1.13.0) (2026-11-07)


### Features

* **client:** find an error by code with its meta typed ([d439c21](https://github.com/haddowg/json-api-ts/commit/d439c21b8b322de060e586c03a5d6c4f8ebc5a8a))

## [1.12.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.11.0...json-api-client-v1.12.0) (2026-11-06)


### Features

* **client:** keep descriptor TSDoc on type and relation accessors ([a8c5bec](https://github.com/haddowg/json-api-ts/commit/a8c5becdcc810f120848563c336575c219c93867))

## [1.11.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.10.1...json-api-client-v1.11.0) (2026-11-03)


### Features

* **client:** type sort family keys in the sort union ([a26fb3e](https://github.com/haddowg/json-api-ts/commit/a26fb3e1decc12834df86b851832d043032b3aef))

## [1.10.1](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.10.0...json-api-client-v1.10.1) (2026-11-02)


### Bug Fixes

* **client:** require ajv 8.20.0 or later for response validation ([#111](https://github.com/haddowg/json-api-ts/issues/111)) ([cf22159](https://github.com/haddowg/json-api-ts/commit/cf221594883f11d5c39f60ce3d0437d1e4837ab8))

## [1.10.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.9.0...json-api-client-v1.10.0) (2026-10-31)


### Features

* **client:** type a compound document's included by the types it can carry ([6e6bfef](https://github.com/haddowg/json-api-ts/commit/6e6bfef46044fd37f1bbceaaf5a6e725fc1f231e))

## [1.9.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.8.0...json-api-client-v1.9.0) (2026-10-27)


### Features

* **client:** return the URL an action answers with instead of following it ([44cc7ae](https://github.com/haddowg/json-api-ts/commit/44cc7ae65b62726e06e4cf4fa2d781d2571f7d53))

## [1.8.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.7.0...json-api-client-v1.8.0) (2026-10-27)


### Features

* **client:** describe operation scopes and polymorphic relations ([c97f566](https://github.com/haddowg/json-api-ts/commit/c97f566a7788ff944cd6656b26193b271fd6f79d))

## [1.7.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.6.0...json-api-client-v1.7.0) (2026-10-26)


### Features

* **client:** carry an action's declared safety on its descriptor ([05286a8](https://github.com/haddowg/json-api-ts/commit/05286a891a54b8dba2de04021244138c2bf6b4c8))

## [1.6.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.5.0...json-api-client-v1.6.0) (2026-10-26)


### Features

* **client:** type a resource's declared links on $links ([9b71969](https://github.com/haddowg/json-api-ts/commit/9b71969a62f1811dee3a5afe649c7e95b44d77a6))


### Bug Fixes

* **client:** key declared links by a string so apps can export bound APIs ([916b115](https://github.com/haddowg/json-api-ts/commit/916b11550312d34126fade77298f02b915f2ab89))
* **client:** read $self as the href of a link object self link ([#80](https://github.com/haddowg/json-api-ts/issues/80)) ([9900e2a](https://github.com/haddowg/json-api-ts/commit/9900e2a11108db3ccba76a413a4bd6cab5fb9c8e))

## [1.5.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.4.1...json-api-client-v1.5.0) (2026-10-26)


### Features

* **client:** describe operation examples with ApiExamples ([f059560](https://github.com/haddowg/json-api-ts/commit/f0595601fbd0b2049675d17ef310e4819ce3a49d))

## [1.4.1](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.4.0...json-api-client-v1.4.1) (2026-10-26)


### Bug Fixes

* **client:** take a string or a Blob for a text request body ([bb21658](https://github.com/haddowg/json-api-ts/commit/bb21658f6295032017d26a21f21ef0cbb982ff69))

## [1.4.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.3.1...json-api-client-v1.4.0) (2026-10-26)


### Features

* **client:** choose an action's response and request media types ([26e7217](https://github.com/haddowg/json-api-ts/commit/26e72171f0a1d1bff3e4b104ecc030bd16850a91))
* **client:** take a multipart or form body as typed fields ([9fdd967](https://github.com/haddowg/json-api-ts/commit/9fdd967ee02e09e7ac0c24b1d99dfcff76cf0666))


### Bug Fixes

* **client:** send the JSON:API content type on every POST ([8c231e0](https://github.com/haddowg/json-api-ts/commit/8c231e06a12d8da65612f6e6670bd01b7fefd6da))

## [1.3.1](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.3.0...json-api-client-v1.3.1) (2026-10-24)


### Bug Fixes

* **client:** only follow same-origin links ([#63](https://github.com/haddowg/json-api-ts/issues/63)) ([4522de1](https://github.com/haddowg/json-api-ts/commit/4522de1657a6bc6aca85239acaddc3dd340207ce))

## [1.3.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.2.0...json-api-client-v1.3.0) (2026-10-24)


### Features

* **client:** type write-only relations and per-side pivots ([b307292](https://github.com/haddowg/json-api-ts/commit/b307292cea14d0653280993ca6c1fa9282a475e2))

## [1.2.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.1.0...json-api-client-v1.2.0) (2026-10-23)


### Features

* **angular:** type nextPage() and prevPage() by the page that answered ([99ff1e9](https://github.com/haddowg/json-api-ts/commit/99ff1e93e2889fbd7a8074ad8d86c297db92f67e))
* **client:** describe renamed page keys and strategy menus, and type $page ([99ff1e9](https://github.com/haddowg/json-api-ts/commit/99ff1e93e2889fbd7a8074ad8d86c297db92f67e))
* **client:** type error codes and add a hasErrorCode guard ([d50ce2e](https://github.com/haddowg/json-api-ts/commit/d50ce2ea85f018d6d9ff80fc9f669851a792df93))
* **client:** type the page argument from the collection's paginator ([99ff1e9](https://github.com/haddowg/json-api-ts/commit/99ff1e93e2889fbd7a8074ad8d86c297db92f67e))
* **codegen:** read the x-paginator stamp and support generator contract 3 ([99ff1e9](https://github.com/haddowg/json-api-ts/commit/99ff1e93e2889fbd7a8074ad8d86c297db92f67e))


### Bug Fixes

* **client:** add the fixed paginator kind ([acbcf06](https://github.com/haddowg/json-api-ts/commit/acbcf06482ecdbfeda211afca4effdfa16564393))
* **client:** resolve server links against the base URL per RFC 3986 ([acbcf06](https://github.com/haddowg/json-api-ts/commit/acbcf06482ecdbfeda211afca4effdfa16564393))
* **codegen:** detect pagination from the page object parameter ([acbcf06](https://github.com/haddowg/json-api-ts/commit/acbcf06482ecdbfeda211afca4effdfa16564393))
* **codegen:** name the kinds a MultiPaginator menu offers ([acbcf06](https://github.com/haddowg/json-api-ts/commit/acbcf06482ecdbfeda211afca4effdfa16564393))
* **codegen:** run the CLI when invoked through a bin symlink ([acbcf06](https://github.com/haddowg/json-api-ts/commit/acbcf06482ecdbfeda211afca4effdfa16564393))

## [1.1.0](https://github.com/haddowg/json-api-ts/compare/json-api-client-v1.0.0...json-api-client-v1.1.0) (2026-10-21)


### Features

* **client:** accept an AbortSignal on reads and pass it to the transport ([#44](https://github.com/haddowg/json-api-ts/issues/44)) ([45ff501](https://github.com/haddowg/json-api-ts/commit/45ff501d2012e61b9eb587beac18c63bdc614435))

## 1.0.0 (2026-07-13)


### ⚠ BREAKING CHANGES

* **client:** a document action's generated input is now flat resource input (not the raw envelope) and its result is the materialised resource (not the raw document); regenerate the client to pick up the new types.
* read query types are narrower. get(id, query) no longer accepts filter/sort/page; list(query)'s filter keys and sort tokens must be ones the type's OpenAPI document advertises (an unadvertised key/token, or any filter/sort on a type that advertises none, is now a compile error). Regenerate the client from your /docs.json to pick up the new descriptor fields.

### Features

* **client:** carry per-relation withCount + report the real empty-page kind ([#22](https://github.com/haddowg/json-api-ts/issues/22)) ([1b8f082](https://github.com/haddowg/json-api-ts/commit/1b8f082a3132da22e0267c6a74b11511762e6a98))
* **client:** custom actions + atomic transaction builder + per-relation verb gating ([#7](https://github.com/haddowg/json-api-ts/issues/7)) ([3c7e15e](https://github.com/haddowg/json-api-ts/commit/3c7e15e5a41a1e91569f5a23e4ca2c91e9137822))
* **client:** derive the custom-action surface from the descriptor ([#20](https://github.com/haddowg/json-api-ts/issues/20)) ([f66d6d4](https://github.com/haddowg/json-api-ts/commit/f66d6d40984ef5c12d44051796b76b38e63a3677))
* **client:** finalize reads — sparse fieldsets, withCount, cursor, content negotiation ([#9](https://github.com/haddowg/json-api-ts/issues/9)) ([9974b55](https://github.com/haddowg/json-api-ts/commit/9974b5537ced8b51f3924b67daaab303bf165cf7))
* **client:** infer per-op positional result types for client.atomic ([#8](https://github.com/haddowg/json-api-ts/issues/8)) ([6687719](https://github.com/haddowg/json-api-ts/commit/6687719fa9a71129562821778a504190cd1a784b))
* **client:** the read runtime — transport, materialise, pagination, typed fluent reads ([#4](https://github.com/haddowg/json-api-ts/issues/4)) ([662c40b](https://github.com/haddowg/json-api-ts/commit/662c40bf387820b39ce6bf698b1f005016bef356))
* **client:** type meta.pivot from the descriptor instead of erasing it to a boolean ([#23](https://github.com/haddowg/json-api-ts/issues/23)) ([424c4f3](https://github.com/haddowg/json-api-ts/commit/424c4f3d26887761a02f05894dc058dbb9e96627))
* **client:** writes — flat-input envelope, pointer remapping, create/update/delete + relationship mutation ([#6](https://github.com/haddowg/json-api-ts/issues/6)) ([2e4afc9](https://github.com/haddowg/json-api-ts/commit/2e4afc9eb3b9edd05f1e9602d680f6c71e163e1c))
* **codegen:** generate a typed descriptor and client from the OpenAPI spec ([#1](https://github.com/haddowg/json-api-ts/issues/1)) ([003289d](https://github.com/haddowg/json-api-ts/commit/003289d24b20946779317084b860930aa3e740b6))
* narrow include/sort/filter to the OpenAPI-advertised values ([#16](https://github.com/haddowg/json-api-ts/issues/16)) ([0804af5](https://github.com/haddowg/json-api-ts/commit/0804af5ba66c981662d9314c3e9590cbe4ea182f))
* opt-in validation seam — emitted schemas, validate? hook, ajv adapter ([#11](https://github.com/haddowg/json-api-ts/issues/11)) ([3a88dd2](https://github.com/haddowg/json-api-ts/commit/3a88dd25f08e43ac65fc0f030b3d77c7b5738988))


### Bug Fixes

* **client:** make the descriptor faithful to per-relation exposure + structured filters ([#21](https://github.com/haddowg/json-api-ts/issues/21)) ([a797240](https://github.com/haddowg/json-api-ts/commit/a79724036e165fc22d686380ad8d76d0e5dae1c3))
* **codegen:** resolve a related collection's paginator per relation ([#30](https://github.com/haddowg/json-api-ts/issues/30)) ([8521cb5](https://github.com/haddowg/json-api-ts/commit/8521cb578c3ef3d87c063be0626b40d8c18875ed))
