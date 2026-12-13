export type LanguageCode =
  | 'es'
  | 'en'
  | 'fr'
  | 'de'
  | 'pt'
  | 'it'
  | 'ja'
  | 'ko'
  | 'zh'
  | 'ru'
  | 'ar'
  | 'hi';

export interface LanguageOption {
  code: LanguageCode;
  shortLabel: string;
  nativeName: string;
  dir: 'ltr' | 'rtl';
}

export const SUPPORTED_LANGUAGES: LanguageOption[] = [
  { code: 'es', shortLabel: 'ES', nativeName: 'Español', dir: 'ltr' },
  { code: 'en', shortLabel: 'EN', nativeName: 'English', dir: 'ltr' },
  { code: 'fr', shortLabel: 'FR', nativeName: 'Français', dir: 'ltr' },
  { code: 'de', shortLabel: 'DE', nativeName: 'Deutsch', dir: 'ltr' },
  { code: 'pt', shortLabel: 'PT', nativeName: 'Português', dir: 'ltr' },
  { code: 'it', shortLabel: 'IT', nativeName: 'Italiano', dir: 'ltr' },
  { code: 'ja', shortLabel: 'JA', nativeName: '日本語', dir: 'ltr' },
  { code: 'ko', shortLabel: 'KO', nativeName: '한국어', dir: 'ltr' },
  { code: 'zh', shortLabel: 'ZH', nativeName: '简体中文', dir: 'ltr' },
  { code: 'ru', shortLabel: 'RU', nativeName: 'Русский', dir: 'ltr' },
  { code: 'ar', shortLabel: 'AR', nativeName: 'العربية', dir: 'rtl' },
  { code: 'hi', shortLabel: 'HI', nativeName: 'हिन्दी', dir: 'ltr' },
];

export interface Translations {
  app: {
    playerAria: string;
    consoleAria: string;
    navLibrary: string;
    navEq: string;
    navSpectrum: string;
    navLyrics: string;
    loadAudio: string;
    deck: string;
    tracksShort: string;
    eqShort: string;
    queueShort: string;
    dacShort: string;
    toDark: string;
    toLight: string;
    languageLabel: string;
  };
  deck: {
    volumeWheel: string;
    volumeHint: string;
    vol: string;
    gainStageAria: string;
    gain: string;
    autoGainAria: string;
    active: string;
    inactive: string;
    dspBioAria: string;
    dsp: string;
    dspDirect: string;
    dspWarmth: string;
    dspStandard: string;
    lyricsShow: string;
    lyricsHide: string;
    lyricsBtn: string;
    /** Short word on the light/dark key, not the aria label. */
    themeDark: string;
    themeLight: string;
    /** Tooltip on the Lyrics key once a third-party lyrics app is set. */
    lyricsAppHint: string;
    /** Button in the empty lyrics panel that opens the configured app. */
    favoriteAdd: string;
    favoriteRemove: string;
    shuffle: string;
    prev: string;
    play: string;
    pause: string;
    next: string;
    repeatAria: string;
    seekAria: string;
    /** Spoken position of the scrubber: `{current}` and `{total}` as mm:ss. */
    seekValue: string;
    upload: string;
    off: string;
  };
  oled: {
    carouselEnable: string;
    carouselDisable: string;
    deepOledAuto: string;
    deepOledOn: string;
    deepOledOff: string;
    deepOledBattery: string;
    deepOledIdle: string;
    deepOledHidden: string;
    deepOledManual: string;
    deepOledStatus: string;
    deepOledStandby: string;
    lyricsOffline: string;
    lyricsOnline: string;
    lyricsSearching: string;
    backToCover: string;
    coverShort: string;
    searchingLyrics: string;
    noAutoLyrics: string;
    artist: string;
    songTitle: string;
    search: string;
    downloadCover: string;
    downloadShort: string;
    searchingShort: string;
    replaceCover: string;
    swipeHint: string;
    carouselPrev: string;
    carouselNext: string;
    switchToTrack: string;
    /** Tooltip and accessible hint for holding a cover to open its album. */
    albumHoldHint: string;
    /** Label of the record sheet that lists the album of the cover on screen. */
    albumTracks: string;
    openInLyricsApp: string;
    followLive: string;
    directBypass: string;
    analogWarmth: string;
    tenBandDsp: string;
    coverAlt: string;
  };
  lib: {
    title: string;
    trackSingle: string;
    trackPlural: string;
    fullLibrary: string;
    downloading: string;
    completeCovers: string;
    completeLyrics: string;
    importAudio: string;
    all: string;
    newPlaylist: string;
    newContainerPlaceholder: string;
    createAndSave: string;
    cancel: string;
    renamePlaceholder: string;
    saveName: string;
    saved: string;
    customContainer: string;
    play: string;
    organizeTracks: string;
    rename: string;
    save: string;
    confirm: string;
    deleteListAria: string;
    deleteListTitle: string;
    selectTracksFor: string;
    done: string;
    recentlyPlayed: string;
    clear: string;
    noRecentSessions: string;
    inProgress: string;
    now: string;
    minAgo: string;
    hoursAgo: string;
    daysAgo: string;
    dropHintBeforeIcon: string;
    dropHintAfterIcon: string;
    emptyContainerTitle: string;
    emptyContainerDesc: string;
    organizeLibraryTracks: string;
    downloadCoverInternet: string;
    replaceCover: string;
    viewOrSearchLyrics: string;
    organizeInLists: string;
    removeFromList: string;
    removeTrack: string;
    containersForTrack: string;
    closeListSelector: string;
    coverMenuTitle: string;
    coverFromFile: string;
    coverFromFileRecord: string;
    coverUndo: string;
    coverUndoRecord: string;
    coverNoArt: string;
    coverReadError: string;
    coverNoUndo: string;
    coverAlbumDisc: string;
    coverAlbumPerArtist: string;
    noPlaylistsYet: string;
    newListWithTrackPlaceholder: string;
    create: string;
    reconnectTitle: string;
    reconnectAction: string;
    permissionTitle: string;
    permissionAction: string;
    missingBadge: string;
    missingBadgeHint: string;
    bulkRefreshTitle: string;
    bulkRefreshAction: string;
    bulkRefreshDismiss: string;
    missingRemoveAction: string;
    healthStorage: string;
    healthStorageHigh: string;
    healthStorageCritical: string;
    healthWriteFailures: string;
    healthEstimatedDuration: string;
    healthRefresh: string;
    filterMissing: string;
    filterNoCover: string;
    filterNoLyrics: string;
    filterFavorite: string;
    filterClear: string;
    filters: string;
    importProgress: string;
    searchPlaceholder: string;
    clearSearch: string;
    sortLabel: string;
    sortTitle: string;
    sortArtist: string;
    sortAlbum: string;
    sortAdded: string;
    sortPlays: string;
    viewLabel: string;
    viewSongs: string;
    viewAlbums: string;
    viewArtists: string;
    viewGenres: string;
    viewFolders: string;
    unknownAlbum: string;
    unknownArtist: string;
    /** Album card whose tracks name different artists and carry no album artist. */
    variousArtists: string;
    unknownGenre: string;
    unknownFolder: string;
    queueTitle: string;
    queueClose: string;
    queueEmpty: string;
    queueMoveUp: string;
    queueMoveDown: string;
    queueRemove: string;
    playNext: string;
    addToQueue: string;
    /** Card action that starts the record with shuffle on. */
    shufflePlay: string;
    noResults: string;
  };
  eq: {
    title: string;
    subtitle: string;
    autoGain: string;
    directOn: string;
    direct: string;
    warmth: string;
    resetAria: string;
    bypassActive: string;
    bandAria: string;
    crossfade: string;
    crossfadeDesc: string;
    crossfadeOff: string;
    crossfadeSec: string;
    crossfadeAria: string;
    sleepTimerTitle: string;
    sleepTimerOff: string;
    sleepTimerTrack: string;
    sleepTimerAlbum: string;
    sleepTimerRemaining: string;
    presets: {
      flat: string;
      hifi: string;
      sub: string;
      vocal: string;
      analog: string;
    };
  };
  spec: {
    title: string;
    subtitle: string;
    autoGain: string;
    off: string;
    oscTitle: string;
    waterfallTitle: string;
    idle: string;
    amberPalette: string;
    phosphorPalette: string;
    resume: string;
    freeze: string;
    resumeTitle: string;
    freezeTitle: string;
    sourceCodec: string;
    gainStage: string;
    agcActive: string;
    agcOff: string;
    dspEngine: string;
    direct: string;
    tenBand: string;
    flatBypass: string;
    warmthActive: string;
    biquadActive: string;
    loudnessDac: string;
    limiter: string;
    deepOledLabel: string;
    deepOledActiveFps: string;
    deepOledStandby: string;
  };
  lyrics: {
    offline: string;
    online: string;
    synced: string;
    autoSearch: string;
    downloadCover: string;
    downloading: string;
    searchOnline: string;
    artistPlaceholder: string;
    titlePlaceholder: string;
    searchBtn: string;
    searchingTitle: string;
    searchingSub: string;
    unavailable: string;
    unavailableHint: string;
    notFoundError: string;
  };
  err: {
    coverNotFound: string;
    coverNotReplaced: string;
  };
  /**
   * Rendered by the last-resort error boundary, which lives above the language
   * provider: it reads the persisted locale instead of the context.
   */
  errorBoundary: {
    title: string;
    message: string;
    retry: string;
    reload: string;
  };
  about: {
    buttonLabel: string;
    title: string;
    close: string;
    authorLabel: string;
    saveFeed: string;
    createdDateLabel: string;
    versionLabel: string;
    platformsLabel: string;
    updatesTitle: string;
    autoCheckLabel: string;
    autoCheckDesc: string;
    checkNow: string;
    checking: string;
    upToDate: string;
    updateAvailable: string;
    checkError: string;
    lastChecked: string;
    neverChecked: string;
    reloadToApply: string;
    downloadUpdate: string;
    feedUrlLabel: string;
    resetFeed: string;
  };
  settings: {
    buttonLabel: string;
    shortLabel: string;
    title: string;
    tabGeneral: string;
    tabAudio: string;
    tabLibrary: string;
    tabAbout: string;
    appearanceTitle: string;
    themeLabel: string;
    themeDark: string;
    waveStyleLabel: string;
    waveStyleBars: string;
    waveStyleMirror: string;
    waveStyleLed: string;
    waveStyleScope: string;
    waveStyleRibbon: string;
    waveStyleMatrix: string;
    waveStyleRadial: string;
    transportSizeLabel: string;
    transportSizeDesc: string;
    transportSizeSmall: string;
    transportSizeNormal: string;
    transportSizeLarge: string;
    transportFrameLabel: string;
    transportFrameDesc: string;
    transportFrameNone: string;
    transportFrameSquare: string;
    transportFrameRound: string;
    themeLight: string;
    deepOledLabel: string;
    deepOledDesc: string;
    hapticFeedbackLabel: string;
    hapticFeedbackDesc: string;
    statusBarLabel: string;
    statusBarDesc: string;
    oledDepthLabel: string;
    oledDepthDesc: string;
    lyricsAppTitle: string;
    lyricsAppDesc: string;
    lyricsAppPlaceholder: string;
    /** Shown when the saved template is not an http(s) URL. */
    lyricsAppInvalid: string;
    oledProtectorLabel: string;
    oledProtectorDesc: string;
    audioTitle: string;
    autoGainDesc: string;
    gainStageLabel: string;
    outputLabel: string;
    outputDesc: string;
    outputDefault: string;
    outputUnsupported: string;
    outputPermission: string;
    outputRefresh: string;
    outputError: string;
    budsLabel: string;
    budsDesc: string;
    budsConnect: string;
    budsDisconnect: string;
    budsNotPaired: string;
    budsLeft: string;
    budsRight: string;
    budsCase: string;
    dspModeLabel: string;
    libraryTitle: string;
    librarySummary: string;
    addFolderBtn: string;
    addFolderDesc: string;
    /** Same slot where the platform can only hand over files, not a folder. */
    addSongsBtn: string;
    addSongsDesc: string;
    addPathLabel: string;
    addPathPlaceholder: string;
    addPathBtn: string;
    scanAllBtn: string;
    scanning: string;
    /** Backfill of the disc number on rows imported before the tags were read for it. */
    backfillNumbersBtn: string;
    /** Result line: `{scanned}`, `{written}`, `{none}` and `{unreadable}` counts. */
    backfillNumbersSummary: string;
    importFilesBtn: string;
    includeSubfolders: string;
    includeSubfoldersDesc: string;
    autoScanLabel: string;
    autoScanDesc: string;
    autoMetaLabel: string;
    autoMetaDesc: string;
    configuredSources: string;
    noSourcesYet: string;
    sourceKindHandle: string;
    sourceKindDirectory: string;
    sourceKindPath: string;
    rescanFolder: string;
    linkFolderFiles: string;
    removeFolder: string;
    tracksCountLabel: string;
    lastScanLabel: string;
    neverScanned: string;
    removeFolderQuestion: string;
    removeFolderWithTracks: string;
    removeFolderKeepTracks: string;
    removeFolderCancel: string;
    archiveTitle: string;
    archiveDesc: string;
    archiveUrlLabel: string;
    archiveUrlPlaceholder: string;
    archiveImportBtn: string;
    archiveResolving: string;
    archiveCancel: string;
    archiveErrorUrl: string;
    archiveErrorItem: string;
    backupTitle: string;
    backupDesc: string;
    backupExport: string;
    backupImport: string;
    backupDone: string;
    backupSettingsNote: string;
    backupError: string;
    backupExportFailed: string;
    backupExportSaved: string;
    backupExportFailedWrite: string;
    backupConfirmTitle: string;
    backupConfirmBody: string;
    backupConfirmEmpty: string;
    backupConfirmRenames: string;
    backupConfirmApply: string;
  };
}
