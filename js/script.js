// --- DATA & STATE MANAGEMENT ---
let state = 0;
let selectedMaterial = null;
let currentLoad = 0;
let currentDepth = 0;
let simTimerId = null;
let undoStack = [];
let historyIndex = -1;
let isApplyingHistory = false;
let currentManualAudio = null;

const materialData = {
    "UHMWPE": {
        maxLoad: 16.3,
        dispMaxLoad: 68,
        maxDepth: 75,
        forceMaxDepth: 15.0,
        contactDepth: 47,
        elasticDepth: 28,
        poisson: 0.46,
        color: 0xb8b8b8,
        graphSeed: 11
    },
    "UHMWPE-2Al2O3": {
        maxLoad: 16.8,
        dispMaxLoad: 71,
        maxDepth: 79,
        forceMaxDepth: 15.5,
        contactDepth: 58,
        elasticDepth: 21,
        poisson: 0.43,
        color: 0x6699ff,
        graphSeed: 23
    },
    "UHMWPE-5Al2O3": {
        maxLoad: 15.0,
        dispMaxLoad: 73,
        maxDepth: 80,
        forceMaxDepth: 13.5,
        contactDepth: 38,
        elasticDepth: 42,
        poisson: 0.41,
        color: 0xff9933,
        graphSeed: 37
    }
};

const materialGraphImages = {
    "UHMWPE": "img/UHMWPE(1).png",
    "UHMWPE-2Al2O3": "img/UHMWPE-2Al2O3(1).png",
    "UHMWPE-5Al2O3": "img/UHMWPE-5Al2O3(1).png"
};

const unloadExponent = 1.55;
const berkovichAreaConstant = 24.5;
const oliverPharrEpsilon = 0.75;
const diamondModulusGPa = 1141;
const diamondPoisson = 0.07;
const sampleWidth = 1.2;
const sampleDepthSize = 0.86;
const sampleHeight = 0.34;
const sampleTopLocalY = sampleHeight / 2;
const sampleWorldY = -0.67;
const sampleTopWorldY = sampleWorldY + sampleTopLocalY;
const maxVisualIndentDepth = 0.038;

function contactAreaNm2(data) {
    return berkovichAreaConstant * data.contactDepth * data.contactDepth;
}

function contactStiffnessMicroNPerNm(data) {
    return (oliverPharrEpsilon * data.maxLoad) / Math.max(data.maxDepth - data.contactDepth, 0.001);
}

function calculateMechanicalProperties(materialName) {
    const data = materialData[materialName];
    const area = contactAreaNm2(data);
    const hardness = (data.maxLoad / area) * 1000;
    const stiffness = contactStiffnessMicroNPerNm(data);
    const reducedModulus = (Math.sqrt(Math.PI) / 2) * stiffness * 1000 / Math.sqrt(area);
    const diamondCompliance = (1 - diamondPoisson * diamondPoisson) / diamondModulusGPa;
    const specimenCompliance = Math.max((1 / reducedModulus) - diamondCompliance, 0.0001);
    const elasticModulus = (1 - data.poisson * data.poisson) / specimenCompliance;

    return {
        area,
        stiffness,
        hardness,
        reducedModulus,
        elasticModulus
    };
}

function clearMechanicalOutputs() {
    dom["out-contact-depth"].innerText = "--";
}

function updateMechanicalOutputs(materialName) {
    const data = materialData[materialName];
    dom["out-contact-depth"].innerText = data.contactDepth.toFixed(1);
}

// --- DOM REFERENCES ---
const dom = {};

function cacheDom() {
    [
        "instruction-text", "btn-audio", "btn-power", "btn-start", "btn-partial",
        "btn-final", "btn-graph", "btn-reset", "btn-error-ok", "error-msg",
        "error-modal", "out-status", "out-mat", "out-max-force", "out-load",
        "out-depth", "out-contact-depth",
        "graph-placeholder", "result-graph-image", "language-select",
        "btn-undo", "btn-redo"
    ].forEach((id) => {
        dom[id] = document.getElementById(id);
    });
}

// --- AUDIO INSTRUCTIONS ---
let audioEnabled = true;
let availableVoices = [];
let currentLanguage = "hi";
let currentInstructionKey = "initial";

const hindiAudioFiles = {
    initial: "audio/Sound 01.wav",
    powerOn: "audio/Sound 01-2.wav",
    selectMount: "audio/Sound 01-2.wav",
    mounted: "audio/Sound 01-3.wav",
    holdComplete: "audio/Sound 01-4.wav",
    partialComplete: "audio/Sound 01-5.wav",
    complete: "audio/Sound 01-6.wav",
    results: "audio/Sound 01-7.wav",
    restart: "audio/Sound 01-8.wav"
};

const chainedInstructionAfterAudio = {
    results: "restart"
};

const instructionText = {
    initial: {
        en: "Switch on the machine by clicking the POWER ON button.",
        hi: "मशीन चालू करने के लिए POWER ON बटन पर क्लिक करें..."
    },
    powerOn: {
        en: "Machine has started. The doors are opening. Drag the sample from the list and place it on the stage.",
        hi: "मशीन शुरू हो गई है... दरवाज़े खुल रहे हैं... List से sample को drag करके stage पर रखें..."
    },
    selectMount: {
        en: "Drag the selected sample into the open nanoindenter stage, or click the stage to mount it.",
        hi: "List से sample को drag करके stage पर रखें..."
    },
    mounted: {
        en: "Sample mounted successfully. Now click START INDENTATION.",
        hi: "Sample सफलतापूर्वक लग गया है... अब START INDENTATION पर क्लिक करें..."
    },
    loading: {
        en: "Indentation is running. The displayed readings are limited to spreadsheet data points only.",
        hi: "Indentation चल रही है... readings केवल spreadsheet में उपलब्ध data के अनुसार दिखाई जाएंगी..."
    },
    holding: {
        en: "Hold phase is in progress. No new force-depth reading is available, so the previous reading is held.",
        hi: "Hold phase चल रहा है... नया force-depth data उपलब्ध नहीं है, इसलिए पिछली reading ही रखी गई है..."
    },
    holdComplete: {
        en: "Hold phase is complete. Click PARTIAL UNLOAD.",
        hi: "Hold phase पूरा हो गया है... PARTIAL UNLOAD पर क्लिक करें..."
    },
    partial: {
        en: "Partial unload is in progress. No partial-unload reading is available, so the previous reading is held.",
        hi: "Partial unload चल रहा है... partial-unload reading उपलब्ध नहीं है, इसलिए पिछली reading ही रखी गई है..."
    },
    partialComplete: {
        en: "Partial unloading is complete. Now click FINAL UNLOAD.",
        hi: "Partial unloading पूरी हो गई है... अब FINAL UNLOAD पर क्लिक करें..."
    },
    final: {
        en: "Final unload is in progress.",
        hi: "Final unload चल रहा है..."
    },
    complete: {
        en: "Indentation cycle is complete. Click SHOW RESULTS.",
        hi: "Indentation cycle पूरा हो गया है... SHOW RESULTS पर क्लिक करें..."
    },
    results: {
        en: "Review the load-displacement graph, contact depth, hardness, and elastic modulus.",
        hi: "Load-displacement graph... Contact depth... Hardness... और Elastic Modulus देखें..."
    },
    restart: {
        en: "Click RESET to start again.",
        hi: "दोबारा शुरू करने के लिए... RESET पर क्लिक करें..."
    }
};

const errorText = {
    machineOff: {
        en: "Machine is OFF. Power on first.",
        hi: "मशीन बंद है। पहले POWER ON करें।"
    },
    selectMaterial: {
        en: "Select a material by dragging first.",
        hi: "पहले कोई सामग्री चुनें।"
    },
    loadSpecimen: {
        en: "Load specimen before starting.",
        hi: "शुरू करने से पहले नमूना लगाएँ।"
    },
    alreadyStarted: {
        en: "Indentation already started.",
        hi: "इंडेंटेशन पहले ही शुरू हो चुका है।"
    },
    partialUnavailable: {
        en: "Cannot perform partial unload now.",
        hi: "अभी आंशिक अनलोड नहीं किया जा सकता।"
    },
    finalUnavailable: {
        en: "Perform partial unload first.",
        hi: "पहले आंशिक अनलोड करें।"
    },
    wrongStep: {
        en: "You clicked the wrong button. Please follow the highlighted instruction box.",
        hi: "आपने गलत button click किया है। कृपया highlighted instruction box follow करें।"
    },
    powerAlreadyOn: {
        en: "Machine is already ON. Please continue with the highlighted next step.",
        hi: "Machine पहले से ON है। कृपया highlighted next step follow करें।"
    },
    chooseSampleFirst: {
        en: "Please choose and drag a specimen from the list first.",
        hi: "कृपया पहले list से specimen चुनकर drag करें।"
    },
    waitForAudio: {
        en: "Please wait until the current voice instruction finishes.",
        hi: "कृपया current voice instruction पूरा होने तक wait करें।"
    }
};

function stripInstructionText(html) {
    const scratch = document.createElement("div");
    scratch.innerHTML = html;
    return scratch.textContent.replace(/\s+/g, " ").trim();
}

function loadVoices() {
    if (!("speechSynthesis" in window)) {
        return;
    }
    availableVoices = window.speechSynthesis.getVoices();
}

function preferredVoice() {
    if (currentLanguage === "hi") {
        const hindiVoices = availableVoices.filter((voice) => {
            const lang = voice.lang.toLowerCase();
            return lang === "hi-in" || lang === "hi" || /hindi|हिन्दी|हिंदी|heera|kalpana|madhur/i.test(voice.name);
        });
        return hindiVoices.find((voice) => voice.lang.toLowerCase() === "hi-in") ||
            hindiVoices[0] ||
            null;
    }

    const englishVoices = availableVoices.filter((voice) => /^en/i.test(voice.lang));
    return englishVoices.find((voice) => voice.lang.toLowerCase() === "en-in") ||
        englishVoices.find((voice) => /Microsoft|Google|Natural|Female/i.test(voice.name)) ||
        englishVoices[0] ||
        availableVoices[0] ||
        null;
}

function stopAudioPlayback() {
    if (currentManualAudio) {
        currentManualAudio.pause();
        currentManualAudio.currentTime = 0;
        currentManualAudio = null;
    }
    if ("speechSynthesis" in window) {
        window.speechSynthesis.cancel();
    }
}

function playHindiAudioForKey(instructionKey) {
    const audioPath = hindiAudioFiles[instructionKey];
    if (!audioPath) {
        return false;
    }

    currentManualAudio = new Audio(audioPath);
    currentManualAudio.preload = "auto";
    currentManualAudio.volume = 1;

    currentManualAudio.addEventListener("ended", () => {
        const nextKey = chainedInstructionAfterAudio[instructionKey];
        if (nextKey && state === 7 && audioEnabled && currentLanguage === "hi") {
            updateInstruction(nextKey, { fromAudioChain: true });
        }
    }, { once: true });

    const playPromise = currentManualAudio.play();
    if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(() => {
            dom["btn-audio"].title = "Hindi audio is ready. Click Audio On or click once on the page to play.";
        });
    }
    dom["btn-audio"].title = `Manual Hindi audio: ${audioPath}`;
    return true;
}

function speakRawText(text) {
    if (!audioEnabled || !("speechSynthesis" in window)) {
        return;
    }

    const spokenText = stripInstructionText(text);
    if (!spokenText) {
        return;
    }

    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(spokenText);
    const voice = preferredVoice();
    if (!voice) {
        dom["btn-audio"].title = "Speech voice is not available in this browser.";
        return;
    }

    utterance.voice = voice;
    utterance.lang = voice.lang || "en-US";
    utterance.rate = 0.92;
    utterance.pitch = 1;
    utterance.volume = 1;
    dom["btn-audio"].title = `Voice: ${voice.name}`;
    window.speechSynthesis.speak(utterance);
}

function speakInstruction(text) {
    if (!audioEnabled) {
        return;
    }

    const spokenText = stripInstructionText(text);
    if (!spokenText) {
        return;
    }

    stopAudioPlayback();

    if (currentLanguage === "hi") {
        if (playHindiAudioForKey(currentInstructionKey)) {
            return;
        }
        dom["btn-audio"].title = "Hindi audio file is not available for this step.";
        return;
    }

    speakRawText(spokenText);
}

function toggleAudio() {
    audioEnabled = !audioEnabled;
    dom["btn-audio"].textContent = audioEnabled ? "Audio On" : "Audio Off";
    dom["btn-audio"].setAttribute("aria-pressed", String(audioEnabled));

    if (!audioEnabled) {
        stopAudioPlayback();
        return;
    }

    speakInstruction(localizedInstruction(currentInstructionKey));
}

function localizedInstruction(key) {
    return instructionText[key]?.[currentLanguage] || instructionText[key]?.en || key;
}

function localizedError(key) {
    return errorText[key]?.[currentLanguage] || errorText[key]?.en || key;
}

function instructionLabel() {
    return currentLanguage === "hi" ? "वर्तमान चरण:" : "Current Step:";
}

function setLanguage(language) {
    currentLanguage = language === "hi" ? "hi" : "en";
    const text = localizedInstruction(currentInstructionKey);
    dom["instruction-text"].innerHTML = `<strong>${instructionLabel()}</strong><br>${text}`;
    speakInstruction(text);
}

// --- UI & TOOLTIPS ---
function showError(message) {
    const localizedMessage = errorText[message] ? localizedError(message) : message;
    dom["error-msg"].innerText = localizedMessage;
    dom["error-modal"].style.display = "block";
    if (audioEnabled && currentLanguage === "en") {
        stopAudioPlayback();
        speakRawText(`Error. ${localizedMessage}`);
    }
}

function hideAllTooltips() {
    document.querySelectorAll(".tooltip").forEach((tooltip) => {
        tooltip.style.display = "none";
    });
}

function updateInstruction(text, options = {}) {
    currentInstructionKey = instructionText[text] ? text : currentInstructionKey;
    const localizedText = instructionText[text] ? localizedInstruction(text) : text;
    dom["instruction-text"].innerHTML = `<strong>${instructionLabel()}</strong><br>${localizedText}`;

    if (options.silent) {
        if (options.stopAudio !== false) {
            stopAudioPlayback();
        }
        return;
    }

    if (options.fromAudioChain) {
        const audioPath = hindiAudioFiles[currentInstructionKey];
        if (audioEnabled && currentLanguage === "hi" && audioPath) {
            currentManualAudio = new Audio(audioPath);
            currentManualAudio.preload = "auto";
            currentManualAudio.volume = 1;
            currentManualAudio.play().catch(() => {
                dom["btn-audio"].title = "Hindi audio is ready. Click Audio On or click once on the page to play.";
            });
            dom["btn-audio"].title = `Manual Hindi audio: ${audioPath}`;
        }
        return;
    }

    speakInstruction(localizedText);
}

function showTooltip(id) {
    hideAllTooltips();
    const tooltip = document.getElementById(id);
    if (tooltip) {
        tooltip.style.display = "block";
    }
}

function expectedTooltipForCurrentState() {
    if (state === 0) return "tt-power";
    if (state === 1) return "tt-material";
    if (state === 2) return "tt-drop";
    if (state === 3) return "tt-start";
    if (state === 4) return "tt-partial";
    if (state === 5) return "tt-final";
    if (state === 6) return "tt-graph";
    return null;
}

function refreshStepButtons() {
    const expectedByState = {
        0: "btn-power",
        3: "btn-start",
        4: "btn-partial",
        5: "btn-final",
        6: "btn-graph"
    };
    ["btn-power", "btn-start", "btn-partial", "btn-final", "btn-graph"].forEach((buttonId) => {
        const button = dom[buttonId];
        if (!button) return;
        button.disabled = false;
        const isExpected = expectedByState[state] === buttonId;
        button.classList.toggle("active-step", isExpected);
        button.classList.toggle("inactive-step", !isExpected);
    });
}

function refreshTooltipForCurrentState() {
    const tooltipId = expectedTooltipForCurrentState();
    if (tooltipId) {
        showTooltip(tooltipId);
    } else {
        hideAllTooltips();
    }
}

function showWrongStepError(key = "wrongStep") {
    showError(key);
    refreshTooltipForCurrentState();
}

function isHindiNarrationPlaying() {
    return Boolean(audioEnabled && currentLanguage === "hi" && currentManualAudio && !currentManualAudio.paused);
}

function enableStepControl(buttonId, tooltipId, expectedState) {
    const button = dom[buttonId];
    if (!button) {
        return;
    }

    refreshStepButtons();
    if (tooltipId) {
        showTooltip(tooltipId);
    }

    let shown = false;
    const showExpectedTooltip = () => {
        if (shown || state !== expectedState) {
            return;
        }
        shown = true;
        refreshStepButtons();
        if (tooltipId) {
            showTooltip(tooltipId);
        }
    };

    const shouldWaitForHindiNarration = audioEnabled &&
        currentLanguage === "hi" &&
        currentManualAudio &&
        !currentManualAudio.paused;

    if (!shouldWaitForHindiNarration) {
        showExpectedTooltip();
        return;
    }

    currentManualAudio.addEventListener("ended", showExpectedTooltip, { once: true });
    currentManualAudio.addEventListener("error", showExpectedTooltip, { once: true });
    setTimeout(showExpectedTooltip, 7000);
}


function setOutput(load, depth) {
    currentLoad = load;
    currentDepth = depth;
    dom["out-load"].innerText = load.toFixed(2);
    dom["out-depth"].innerText = depth.toFixed(2);
    updateIndenterForDepth(depth);
    updateIndentMark(depth);
    updateMountedIndicator(depth, load);
}

// --- THREE.JS SETUP ---
let scene;
let camera;
let renderer;
let controls;
let animationFrameId;
let machineGroup;
let leftDoorPivot;
let rightDoorPivot;
let indenterMovingGroup;
let sampleMesh;
let sampleBaseMesh;
let sampleBaseParts = [];
let sampleSurfaceMesh;
let sampleSurfaceGeometry;
let sampleSurfaceBasePositions;
let sampleLabelCanvas;
let sampleLabelTexture;
let sampleLabelPlane;
let stageMesh;
let indentationMark;
let indicatorNeedle;
let indicatorPlunger;
let indicatorReadoutCanvas;
let indicatorReadoutTexture;
let cameraTween = null;
let doorOpenTarget = 0;
let doorOpenProgress = 0;
let indenterEngaged = false;

const indenterIdleY = 1.25;
const tipApexLocalY = -1.365;

function init3D() {
    const container = document.getElementById("three-container");

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x07101b);

    camera = new THREE.PerspectiveCamera(43, container.clientWidth / container.clientHeight, 0.1, 100);
    camera.position.set(5.8, 3.25, 8.4);

    renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    controls = new THREE.OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.target.set(0, 0.05, 0);
    controls.minDistance = 2.4;
    controls.maxDistance = 12;
    controls.maxPolarAngle = Math.PI * 0.78;
    controls.update();

    const ambient = new THREE.AmbientLight(0xffffff, 0.52);
    scene.add(ambient);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.05);
    keyLight.position.set(4, 6, 5);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.width = 2048;
    keyLight.shadow.mapSize.height = 2048;
    scene.add(keyLight);

    const fillLight = new THREE.PointLight(0x99ccff, 0.62, 12);
    fillLight.position.set(-3, 2, 3);
    scene.add(fillLight);

    buildNanoindenter();

    window.addEventListener("resize", resize3D);
    animate3D();
}

function resize3D() {
    const container = document.getElementById("three-container");
    camera.aspect = container.clientWidth / container.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(container.clientWidth, container.clientHeight);
}

function createBox(width, height, depth, color, position, options = {}) {
    const material = new THREE.MeshStandardMaterial({
        color,
        roughness: options.roughness ?? 0.36,
        metalness: options.metalness ?? 0.25,
        transparent: options.transparent ?? false,
        opacity: options.opacity ?? 1
    });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
    mesh.position.set(position.x, position.y, position.z);
    mesh.castShadow = options.castShadow ?? true;
    mesh.receiveShadow = options.receiveShadow ?? true;
    return mesh;
}

function buildNanoindenter() {
    machineGroup = new THREE.Group();
    scene.add(machineGroup);

    const floor = createBox(5.8, 0.24, 3.7, 0x10151d, { x: 0, y: -1.66, z: 0 }, { roughness: 0.28 });
    machineGroup.add(floor);

    const backPanel = createBox(5.6, 3.65, 0.14, 0x8d9298, { x: 0, y: 0.05, z: -1.85 }, { metalness: 0.45 });
    machineGroup.add(backPanel);

    const leftSide = createBox(0.14, 3.5, 3.6, 0xc8cdd2, { x: -2.86, y: 0.0, z: 0 }, { metalness: 0.5 });
    const rightSide = createBox(0.14, 3.5, 3.6, 0xc8cdd2, { x: 2.86, y: 0.0, z: 0 }, { metalness: 0.5 });
    const topCanopy = createBox(5.85, 0.36, 3.75, 0xb8bec5, { x: 0, y: 1.95, z: 0 }, { metalness: 0.62 });
    const lowerLip = createBox(5.95, 0.28, 3.85, 0x0c1018, { x: 0, y: -1.42, z: 0 }, { metalness: 0.35 });
    machineGroup.add(leftSide, rightSide, topCanopy, lowerLip);

    const interiorPanel = createBox(5.15, 2.85, 0.08, 0x20242b, { x: 0, y: 0.05, z: -1.73 }, { metalness: 0.1 });
    machineGroup.add(interiorPanel);
    addPerforationPattern();

    buildDoors();
    buildGantryAndIndenter();
    buildStageAndSample();
}

function addPerforationPattern() {
    const dotMat = new THREE.MeshBasicMaterial({ color: 0x6b7179 });
    const dotGeo = new THREE.CircleGeometry(0.018, 10);

    for (let row = 0; row < 15; row++) {
        for (let col = 0; col < 28; col++) {
            const dot = new THREE.Mesh(dotGeo, dotMat);
            dot.position.set(-2.15 + col * 0.16, -1.0 + row * 0.16, -1.675);
            machineGroup.add(dot);
        }
    }
}

function buildDoors() {
    const glassMaterial = new THREE.MeshPhysicalMaterial({
        color: 0xcfe8ff,
        metalness: 0,
        roughness: 0.05,
        transparent: true,
        opacity: 0.34,
        transmission: 0.18,
        clearcoat: 0.8
    });
    const frameColor = 0xd6d9dc;

    leftDoorPivot = new THREE.Group();
    leftDoorPivot.position.set(-2.75, 0.03, 1.94);
    machineGroup.add(leftDoorPivot);

    rightDoorPivot = new THREE.Group();
    rightDoorPivot.position.set(2.75, 0.03, 1.94);
    machineGroup.add(rightDoorPivot);

    const leftDoor = new THREE.Group();
    leftDoor.add(createBox(2.58, 3.25, 0.08, frameColor, { x: 1.29, y: 0, z: 0 }, { metalness: 0.55 }));
    leftDoor.add(createBox(2.12, 2.65, 0.1, 0xcfe8ff, { x: 1.29, y: -0.02, z: 0.012 }, {
        transparent: true,
        opacity: 0.34,
        roughness: 0.05,
        metalness: 0
    }));
    leftDoor.children[1].material = glassMaterial.clone();
    leftDoor.add(createBox(0.08, 2.72, 0.12, 0x1b2028, { x: 2.38, y: -0.02, z: 0.055 }, { metalness: 0.35 }));

    const rightDoor = new THREE.Group();
    rightDoor.add(createBox(2.58, 3.25, 0.08, frameColor, { x: -1.29, y: 0, z: 0 }, { metalness: 0.55 }));
    rightDoor.add(createBox(2.12, 2.65, 0.1, 0xcfe8ff, { x: -1.29, y: -0.02, z: 0.012 }, {
        transparent: true,
        opacity: 0.34,
        roughness: 0.05,
        metalness: 0
    }));
    rightDoor.children[1].material = glassMaterial.clone();
    rightDoor.add(createBox(0.08, 2.72, 0.12, 0x1b2028, { x: -2.38, y: -0.02, z: 0.055 }, { metalness: 0.35 }));

    leftDoorPivot.add(leftDoor);
    rightDoorPivot.add(rightDoor);
}

function buildGantryAndIndenter() {
    const darkMetal = 0x151a22;
    const columnLeft = createBox(0.38, 2.35, 0.42, darkMetal, { x: -1.5, y: -0.1, z: -0.42 }, { metalness: 0.4 });
    const columnRight = createBox(0.38, 2.35, 0.42, darkMetal, { x: 1.5, y: -0.1, z: -0.42 }, { metalness: 0.4 });
    const bridge = createBox(3.34, 0.42, 0.48, darkMetal, { x: 0, y: 1.15, z: -0.42 }, { metalness: 0.4 });
    machineGroup.add(columnLeft, columnRight, bridge);

    const railMat = new THREE.MeshStandardMaterial({ color: 0x303844, metalness: 0.45, roughness: 0.24 });
    [-1, 1].forEach((x) => {
        const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 3.05, 16), railMat);
        rail.rotation.z = Math.PI / 2;
        rail.position.set(0, 0.85, -0.12 + x * 0.12);
        rail.castShadow = true;
        machineGroup.add(rail);
    });

    const carriage = createBox(0.72, 1.12, 0.62, 0xeef3f6, { x: 0, y: 0.78, z: -0.18 }, { metalness: 0.55, roughness: 0.22 });
    const actuator = new THREE.Mesh(
        new THREE.CylinderGeometry(0.34, 0.34, 0.96, 32),
        new THREE.MeshStandardMaterial({ color: 0x10141c, metalness: 0.48, roughness: 0.3 })
    );
    actuator.rotation.x = Math.PI / 2;
    actuator.position.set(0, 0.78, 0.24);
    actuator.castShadow = true;
    machineGroup.add(carriage, actuator);

    const microscope = new THREE.Mesh(
        new THREE.CylinderGeometry(0.18, 0.26, 0.62, 32),
        new THREE.MeshStandardMaterial({ color: 0x30343d, metalness: 0.35, roughness: 0.28 })
    );
    microscope.position.set(0.48, 0.22, 0.16);
    microscope.castShadow = true;
    machineGroup.add(microscope);

    const lens = new THREE.Mesh(
        new THREE.CylinderGeometry(0.18, 0.18, 0.06, 32),
        new THREE.MeshStandardMaterial({ color: 0x85c7ff, metalness: 0.1, roughness: 0.12 })
    );
    lens.position.set(0.48, -0.12, 0.16);
    machineGroup.add(lens);

    indenterMovingGroup = new THREE.Group();
    indenterMovingGroup.position.set(0, indenterIdleY, 0.18);
    machineGroup.add(indenterMovingGroup);

    const shaft = new THREE.Mesh(
        new THREE.CylinderGeometry(0.038, 0.038, 1.18, 24),
        new THREE.MeshStandardMaterial({ color: 0xd7dde2, metalness: 0.72, roughness: 0.16 })
    );
    shaft.position.y = -0.53;
    shaft.castShadow = true;

    const collar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.115, 0.115, 0.045, 40),
        new THREE.MeshStandardMaterial({ color: 0xf2f4f4, metalness: 0.28, roughness: 0.22 })
    );
    collar.position.y = -1.135;
    collar.castShadow = true;

    const holder = new THREE.Mesh(
        new THREE.CylinderGeometry(0.045, 0.075, 0.09, 40),
        new THREE.MeshStandardMaterial({ color: 0xc8ced3, metalness: 0.62, roughness: 0.18 })
    );
    holder.position.y = -1.19;
    holder.castShadow = true;

    const fineTip = new THREE.Mesh(
        new THREE.ConeGeometry(0.011, 0.16, 32),
        new THREE.MeshStandardMaterial({ color: 0xdfe6ea, metalness: 0.78, roughness: 0.12 })
    );
    fineTip.position.y = -1.285;
    fineTip.rotation.z = Math.PI;
    fineTip.castShadow = true;

    indenterMovingGroup.add(shaft, collar, holder, fineTip);
    buildMountedIndicator();
}

function buildMountedIndicator() {
    const bracketMat = new THREE.MeshStandardMaterial({ color: 0x2a3038, metalness: 0.45, roughness: 0.22 });
    const faceMat = new THREE.MeshStandardMaterial({ color: 0xf1f4f5, metalness: 0.1, roughness: 0.18 });
    const rimMat = new THREE.MeshStandardMaterial({ color: 0x1b2028, metalness: 0.55, roughness: 0.2 });

    const bracket = createBox(0.72, 0.08, 0.08, 0x2a3038, { x: 1.82, y: 0.86, z: 0.18 }, { metalness: 0.45 });
    const bracketPost = createBox(0.08, 0.68, 0.08, 0x2a3038, { x: 2.14, y: 0.54, z: 0.18 }, { metalness: 0.45 });
    bracket.material = bracketMat;
    bracketPost.material = bracketMat;
    machineGroup.add(bracket, bracketPost);

    const dialRim = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.27, 0.055, 48), rimMat);
    dialRim.rotation.x = Math.PI / 2;
    dialRim.position.set(2.14, 0.86, 0.45);
    dialRim.castShadow = true;
    machineGroup.add(dialRim);

    const dialFace = new THREE.Mesh(new THREE.CylinderGeometry(0.235, 0.235, 0.06, 48), faceMat);
    dialFace.rotation.x = Math.PI / 2;
    dialFace.position.set(2.14, 0.86, 0.485);
    machineGroup.add(dialFace);

    for (let i = 0; i < 11; i++) {
        const angle = -Math.PI * 0.78 + i * (Math.PI * 1.56 / 10);
        const tick = createBox(0.012, i % 5 === 0 ? 0.075 : 0.045, 0.008, 0x101010, { x: 0, y: 0, z: 0 }, { metalness: 0 });
        tick.position.set(
            2.14 + Math.sin(angle) * 0.18,
            0.86 + Math.cos(angle) * 0.18,
            0.522
        );
        tick.rotation.z = -angle;
        machineGroup.add(tick);
    }

    indicatorNeedle = new THREE.Group();
    indicatorNeedle.position.set(2.14, 0.86, 0.532);
    const needle = createBox(0.018, 0.18, 0.01, 0xc40000, { x: 0, y: 0.08, z: 0 }, { metalness: 0 });
    indicatorNeedle.add(needle);
    machineGroup.add(indicatorNeedle);

    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.02, 24), rimMat);
    hub.rotation.x = Math.PI / 2;
    hub.position.set(2.14, 0.86, 0.545);
    machineGroup.add(hub);

    indicatorPlunger = new THREE.Mesh(
        new THREE.CylinderGeometry(0.025, 0.025, 0.7, 16),
        new THREE.MeshStandardMaterial({ color: 0xdce4e8, metalness: 0.65, roughness: 0.16 })
    );
    indicatorPlunger.position.set(0.26, 0.26, 0.47);
    indicatorPlunger.castShadow = true;
    machineGroup.add(indicatorPlunger);

    const probeClamp = createBox(0.42, 0.08, 0.1, 0x2a3038, { x: 0.26, y: 0.62, z: 0.47 }, { metalness: 0.45 });
    machineGroup.add(probeClamp);

    indicatorReadoutCanvas = document.createElement("canvas");
    indicatorReadoutCanvas.width = 256;
    indicatorReadoutCanvas.height = 96;
    indicatorReadoutTexture = new THREE.CanvasTexture(indicatorReadoutCanvas);
    const readout = new THREE.Mesh(
        new THREE.PlaneGeometry(0.58, 0.22),
        new THREE.MeshBasicMaterial({ map: indicatorReadoutTexture })
    );
    readout.position.set(2.14, 0.47, 0.515);
    machineGroup.add(readout);
    updateMountedIndicator(0, 0);
}

function buildStageAndSample() {
    stageMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(0.95, 1.08, 0.28, 48),
        new THREE.MeshStandardMaterial({ color: 0x555d66, metalness: 0.55, roughness: 0.24 })
    );
    stageMesh.position.set(0, -1.16, 0.18);
    stageMesh.castShadow = true;
    stageMesh.receiveShadow = true;
    machineGroup.add(stageMesh);

    const stagePlate = createBox(1.75, 0.14, 1.18, 0xdfe5ea, { x: 0, y: -0.93, z: 0.18 }, { metalness: 0.52, roughness: 0.2 });
    machineGroup.add(stagePlate);

    sampleMesh = new THREE.Group();
    sampleMesh.position.set(0, sampleWorldY, 0.18);
    sampleMesh.visible = false;

    sampleBaseParts = [];
    sampleBaseMesh = new THREE.Group();
    const wallThickness = 0.045;
    [
        createBox(sampleWidth, 0.08, sampleDepthSize, 0x999999, { x: 0, y: -sampleHeight / 2 + 0.04, z: 0 }, { roughness: 0.42, metalness: 0.06 }),
        createBox(sampleWidth, sampleHeight, wallThickness, 0x999999, { x: 0, y: 0, z: sampleDepthSize / 2 - wallThickness / 2 }, { roughness: 0.42, metalness: 0.06 }),
        createBox(sampleWidth, sampleHeight, wallThickness, 0x999999, { x: 0, y: 0, z: -sampleDepthSize / 2 + wallThickness / 2 }, { roughness: 0.42, metalness: 0.06 }),
        createBox(wallThickness, sampleHeight, sampleDepthSize, 0x999999, { x: sampleWidth / 2 - wallThickness / 2, y: 0, z: 0 }, { roughness: 0.42, metalness: 0.06 }),
        createBox(wallThickness, sampleHeight, sampleDepthSize, 0x999999, { x: -sampleWidth / 2 + wallThickness / 2, y: 0, z: 0 }, { roughness: 0.42, metalness: 0.06 })
    ].forEach((part) => {
        sampleBaseParts.push(part);
        sampleBaseMesh.add(part);
    });
    sampleMesh.add(sampleBaseMesh);

    sampleSurfaceGeometry = createSampleSurfaceGeometry(46, 34);
    sampleSurfaceBasePositions = sampleSurfaceGeometry.attributes.position.array.slice();
    sampleSurfaceMesh = new THREE.Mesh(
        sampleSurfaceGeometry,
        new THREE.MeshStandardMaterial({ color: 0xa8a8a8, roughness: 0.47, metalness: 0.04, side: THREE.DoubleSide })
    );
    sampleSurfaceMesh.castShadow = true;
    sampleSurfaceMesh.receiveShadow = true;
    sampleMesh.add(sampleSurfaceMesh);

    buildSampleLabel();

    machineGroup.add(sampleMesh);

    indentationMark = new THREE.Mesh(
        new THREE.CircleGeometry(0.045, 3),
        new THREE.MeshBasicMaterial({ color: 0x050505, transparent: true, opacity: 0.32, side: THREE.DoubleSide })
    );
    indentationMark.position.set(0, sampleTopLocalY + 0.012, 0);
    indentationMark.rotation.x = -Math.PI / 2;
    indentationMark.rotation.z = Math.PI / 6;
    indentationMark.visible = false;
    sampleMesh.add(indentationMark);
}

function buildSampleLabel() {
    sampleLabelCanvas = document.createElement("canvas");
    sampleLabelCanvas.width = 512;
    sampleLabelCanvas.height = 128;
    sampleLabelTexture = new THREE.CanvasTexture(sampleLabelCanvas);

    sampleLabelPlane = new THREE.Mesh(
        new THREE.PlaneGeometry(0.92, 0.22),
        new THREE.MeshBasicMaterial({
            map: sampleLabelTexture,
            transparent: true,
            side: THREE.DoubleSide,
            depthWrite: false
        })
    );
    sampleLabelPlane.position.set(0, sampleTopLocalY + 0.018, 0.02);
    sampleLabelPlane.rotation.x = -Math.PI / 2;
    sampleLabelPlane.visible = false;
    sampleMesh.add(sampleLabelPlane);
}

function updateSampleLabel(materialName) {
    if (!sampleLabelCanvas || !sampleLabelTexture || !sampleLabelPlane) {
        return;
    }

    const ctx = sampleLabelCanvas.getContext("2d");
    ctx.clearRect(0, 0, sampleLabelCanvas.width, sampleLabelCanvas.height);
    ctx.fillStyle = "rgba(0, 0, 0, 0)";
    ctx.fillRect(0, 0, sampleLabelCanvas.width, sampleLabelCanvas.height);
    ctx.fillStyle = "#111111";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = materialName.length > 10 ? "bold 50px Arial" : "bold 60px Arial";
    ctx.fillText(materialName, sampleLabelCanvas.width / 2, sampleLabelCanvas.height / 2);
    sampleLabelTexture.needsUpdate = true;
    sampleLabelPlane.visible = Boolean(materialName);
}

function createSampleSurfaceGeometry(segmentsX, segmentsZ) {
    const positions = [];
    const indices = [];

    for (let zIndex = 0; zIndex <= segmentsZ; zIndex++) {
        const z = -sampleDepthSize / 2 + (zIndex / segmentsZ) * sampleDepthSize;
        for (let xIndex = 0; xIndex <= segmentsX; xIndex++) {
            const x = -sampleWidth / 2 + (xIndex / segmentsX) * sampleWidth;
            positions.push(x, sampleTopLocalY + 0.006, z);
        }
    }

    for (let zIndex = 0; zIndex < segmentsZ; zIndex++) {
        for (let xIndex = 0; xIndex < segmentsX; xIndex++) {
            const a = zIndex * (segmentsX + 1) + xIndex;
            const b = a + 1;
            const c = a + segmentsX + 1;
            const d = c + 1;
            indices.push(a, c, b, b, c, d);
        }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    return geometry;
}

function updateSampleMaterial(materialName) {
    const data = materialData[materialName];
    updateSampleLabel(materialName);
    const baseMaterial = new THREE.MeshStandardMaterial({
        color: data.color,
        roughness: 0.42,
        metalness: 0.06
    });
    const surfaceMaterial = new THREE.MeshStandardMaterial({
        color: data.color,
        roughness: 0.5,
        metalness: 0.04,
        side: THREE.DoubleSide
    });
    sampleBaseParts.forEach((part) => {
        part.material = baseMaterial.clone();
    });
    sampleSurfaceMesh.material = surfaceMaterial;
}

function updateIndenterForDepth(depth) {
    if (!indenterMovingGroup || !selectedMaterial) {
        return;
    }

    const visualDepth = depthToWorldDepth(depth);
    const targetY = indenterEngaged ? sampleTopWorldY - visualDepth - tipApexLocalY : indenterIdleY;
    indenterMovingGroup.position.y += (targetY - indenterMovingGroup.position.y) * 0.34;
}

function updateIndentMark(depth) {
    if (!indentationMark || !selectedMaterial) {
        return;
    }
    const data = materialData[selectedMaterial];
    const ratio = Math.min(Math.max(depth / data.maxDepth, 0), 1);
    const visualDepth = depthToWorldDepth(depth);

    deformSampleSurface(depth);
    indentationMark.visible = sampleMesh.visible && ratio > 0.12;
    indentationMark.position.y = sampleTopLocalY - visualDepth * 0.88 + 0.01;
    const scale = 0.34 + ratio * 0.68;
    indentationMark.scale.set(scale, scale, 1);
    indentationMark.material.opacity = 0.10 + ratio * 0.28;
}

function depthToWorldDepth(depthNm) {
    if (!selectedMaterial) {
        return 0;
    }
    const data = materialData[selectedMaterial];
    const ratio = Math.min(Math.max(depthNm / data.maxDepth, 0), 1);
    return ratio * maxVisualIndentDepth;
}

function deformSampleSurface(depthNm) {
    if (!sampleSurfaceGeometry || !sampleSurfaceBasePositions || !selectedMaterial) {
        return;
    }

    const data = materialData[selectedMaterial];
    const ratio = Math.min(Math.max(depthNm / data.maxDepth, 0), 1);
    const visualDepth = depthToWorldDepth(depthNm);
    const positions = sampleSurfaceGeometry.attributes.position.array;
    const contactRadius = 0.012 + ratio * 0.032;
    const sigma = Math.max(contactRadius * 0.38, 0.007);
    const rimWidth = Math.max(contactRadius * 0.1, 0.005);

    for (let i = 0; i < positions.length; i += 3) {
        const x = sampleSurfaceBasePositions[i];
        const baseY = sampleSurfaceBasePositions[i + 1];
        const z = sampleSurfaceBasePositions[i + 2];
        const r = Math.sqrt(x * x + z * z);
        const theta = Math.atan2(z, x);
        const berkovichFacet = 1 + 0.17 * Math.cos(3 * (theta - Math.PI / 2));
        const sink = visualDepth * berkovichFacet * Math.exp(-(r * r) / (2 * sigma * sigma));
        const rim = visualDepth * 0.08 * Math.exp(-Math.pow(r - contactRadius, 2) / (2 * rimWidth * rimWidth));
        positions[i + 1] = baseY - sink + rim;
    }

    sampleSurfaceGeometry.attributes.position.needsUpdate = true;
    sampleSurfaceGeometry.computeVertexNormals();
}

function resetSampleSurface() {
    if (!sampleSurfaceGeometry || !sampleSurfaceBasePositions) {
        return;
    }
    sampleSurfaceGeometry.attributes.position.array.set(sampleSurfaceBasePositions);
    sampleSurfaceGeometry.attributes.position.needsUpdate = true;
    sampleSurfaceGeometry.computeVertexNormals();
}

function updateMountedIndicator(depth, load) {
    if (!indicatorNeedle) {
        return;
    }

    const data = selectedMaterial ? materialData[selectedMaterial] : null;
    const ratio = data ? Math.min(Math.max(depth / data.maxDepth, 0), 1) : 0;
    indicatorNeedle.rotation.z = Math.PI * 0.78 - ratio * Math.PI * 1.56;

    if (indicatorPlunger) {
        indicatorPlunger.position.y = 0.26 - depthToWorldDepth(depth) * 0.45;
    }

    if (indicatorReadoutCanvas && indicatorReadoutTexture) {
        const ctx = indicatorReadoutCanvas.getContext("2d");
        ctx.fillStyle = "#07110c";
        ctx.fillRect(0, 0, indicatorReadoutCanvas.width, indicatorReadoutCanvas.height);
        ctx.fillStyle = "#69ff90";
        ctx.font = "bold 26px Courier New";
        ctx.textAlign = "left";
        ctx.fillText(`${depth.toFixed(1)} nm`, 18, 38);
        ctx.fillStyle = "#9dffb7";
        ctx.font = "bold 18px Courier New";
        ctx.fillText(`${load.toFixed(2)} \u00B5N`, 18, 70);
        indicatorReadoutTexture.needsUpdate = true;
    }
}

function setDoorProgress(progress) {
    const eased = easeInOutCubic(progress);
    leftDoorPivot.rotation.y = -eased * 1.72;
    rightDoorPivot.rotation.y = eased * 1.72;
}

function animateCameraTo(position, target, duration = 1700, callback) {
    cameraTween = {
        startTime: performance.now(),
        duration,
        fromPosition: camera.position.clone(),
        toPosition: new THREE.Vector3(position.x, position.y, position.z),
        fromTarget: controls.target.clone(),
        toTarget: new THREE.Vector3(target.x, target.y, target.z),
        callback
    };
    controls.enabled = false;
}

function updateCameraTween(now) {
    if (!cameraTween) {
        return;
    }

    const rawProgress = Math.min((now - cameraTween.startTime) / cameraTween.duration, 1);
    const progress = easeInOutCubic(rawProgress);

    camera.position.lerpVectors(cameraTween.fromPosition, cameraTween.toPosition, progress);
    controls.target.lerpVectors(cameraTween.fromTarget, cameraTween.toTarget, progress);
    camera.lookAt(controls.target);
    controls.update();

    if (rawProgress >= 1) {
        const done = cameraTween.callback;
        cameraTween = null;
        controls.enabled = true;
        controls.update();
        if (done) {
            done();
        }
    }
}

function animate3D(now = performance.now()) {
    doorOpenProgress += (doorOpenTarget - doorOpenProgress) * 0.08;
    setDoorProgress(doorOpenProgress);

    if (selectedMaterial) {
        updateIndenterForDepth(currentDepth);
    }

    updateCameraTween(now);
    if (controls) {
        controls.update();
    }
    renderer.render(scene, camera);
    animationFrameId = requestAnimationFrame(animate3D);
}

// --- NANOINDENTATION FUNCTION MODEL ---
function easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function smoothStep(t) {
    return t * t * (3 - 2 * t);
}

function seededNoise(seed, index) {
    const x = Math.sin(seed * 78.233 + index * 12.9898) * 43758.5453;
    return x - Math.floor(x);
}

function loadingLoad(data, depth) {
    const t = Math.min(Math.max(depth / data.dispMaxLoad, 0), 1);
    return data.maxLoad * Math.pow(t, 1.07);
}

function unloadingDepthAtLoad(data, load) {
    const loadRatio = Math.min(Math.max(load / data.forceMaxDepth, 0), 1);
    return data.contactDepth + (data.maxDepth - data.contactDepth) * Math.pow(loadRatio, 1 / unloadExponent);
}

function createLoadingPoints(materialName, count = 100) {
    const data = materialData[materialName];
    const points = [];
    for (let i = 0; i < count; i++) {
        const t = i / (count - 1);
        const depth = data.dispMaxLoad * t;
        points.push({
            depth,
            load: loadingLoad(data, depth)
        });
    }
    return points;
}

function createHoldPoints(materialName, count = 44) {
    const data = materialData[materialName];
    const points = [];
    for (let i = 0; i < count; i++) {
        points.push({
            depth: data.dispMaxLoad,
            load: data.maxLoad
        });
    }
    return points;
}

function createUnloadingPoints(materialName, startLoad, endLoad, count = 90) {
    const data = materialData[materialName];
    const points = [];
    for (let i = 0; i < count; i++) {
        const t = i / (count - 1);
        const load = startLoad + (endLoad - startLoad) * smoothStep(t);
        points.push({
            depth: unloadingDepthAtLoad(data, load),
            load
        });
    }
    return points;
}

function createLoadOnlyUnloadPoints(startLoad, endLoad, fixedDepth, count = 60) {
    const points = [];
    for (let i = 0; i < count; i++) {
        points.push({
            depth: fixedDepth,
            load: startLoad
        });
    }
    return points;
}




function runPointSequence(points, duration, onComplete) {
    if (simTimerId) {
        clearInterval(simTimerId);
        simTimerId = null;
    }

    const startTime = performance.now();
    const maxIndex = points.length - 1;

    function step(now) {
        const progress = Math.min((now - startTime) / duration, 1);
        const scaledIndex = progress * maxIndex;
        const lowIndex = Math.floor(scaledIndex);
        const highIndex = Math.min(lowIndex + 1, maxIndex);
        const localT = scaledIndex - lowIndex;
        const a = points[lowIndex];
        const b = points[highIndex];
        const load = a.load + (b.load - a.load) * localT;
        const depth = a.depth + (b.depth - a.depth) * localT;
        setOutput(load, depth);

        if (progress < 1) {
            return;
        }

        clearInterval(simTimerId);
        simTimerId = null;
        if (onComplete) {
            onComplete();
        }
    }

    step(performance.now());
    simTimerId = setInterval(() => step(performance.now()), 33);
}

// --- DRAG AND DROP ---
function setupDragAndDrop() {
    document.querySelectorAll(".material-card").forEach((item) => {
        item.addEventListener("dragstart", (event) => {
            const card = event.currentTarget;
            if (!selectMaterial(card)) {
                event.preventDefault();
                return;
            }

            const materialName = card.getAttribute("data-mat");
            event.dataTransfer.setData("text/plain", materialName);
            event.dataTransfer.effectAllowed = "copy";
        });

        item.addEventListener("click", (event) => {
            selectMaterial(event.currentTarget);
        });
    });

    const stageContainer = document.getElementById("three-container");
    stageContainer.addEventListener("dragover", (event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
    });
    stageContainer.addEventListener("drop", handleDrop);
    // Intentionally no click handler here. Clicking the 3D machine/stage is reserved
    // for OrbitControls view interaction, so it must not show instruction/error boxes.
}

function handleDrop(event) {
    event.preventDefault();

    if (state < 2) {
        showWrongStepError("chooseSampleFirst");
        return;
    }
    if (state >= 3) {
        showWrongStepError("wrongStep");
        return;
    }

    const materialName = event.dataTransfer.getData("text/plain");
    if (!materialName || !materialData[materialName]) {
        showWrongStepError("chooseSampleFirst");
        return;
    }
    mountMaterial(materialName);
}

function selectMaterial(card) {
    if (state < 1) {
        showWrongStepError("machineOff");
        return false;
    }
    if (state >= 3) {
        showWrongStepError("wrongStep");
        return false;
    }

    const materialName = card.getAttribute("data-mat");
    document.querySelectorAll(".material-card").forEach((cardItem) => cardItem.classList.remove("selected"));
    card.classList.add("selected");
    selectedMaterial = materialName;
    state = 2;
    dom["out-status"].innerText = "MATERIAL SELECTED";
    updateInstruction("selectMount", { silent: true, stopAudio: false });
    refreshStepButtons();
    showTooltip("tt-drop");
    commitHistory();
    return true;
}

function mountMaterial(materialName) {
    if (!materialName || !materialData[materialName] || state !== 2) {
        showWrongStepError(state < 2 ? "chooseSampleFirst" : "wrongStep");
        return;
    }

    selectedMaterial = materialName;
    sampleMesh.visible = true;
    updateSampleMaterial(materialName);
    resetSampleSurface();
    indentationMark.visible = false;
    clearMechanicalOutputs();

    dom["out-mat"].innerText = materialName;
    dom["out-max-force"].innerText = `${materialData[materialName].maxLoad.toFixed(1)} \u00B5N`;

    state = 3;
    dom["out-status"].innerText = "SPECIMEN MOUNTED";
    setOutput(0, 0);
    refreshStepButtons();

    updateInstruction("mounted");
    enableStepControl("btn-start", "tt-start", 3);
    animateCameraTo({ x: 2.7, y: 1.24, z: 4.05 }, { x: 0, y: -0.28, z: 0.16 }, 1350);
    commitHistory();
}


// --- RESULT DISPLAY & HISTORY MANAGEMENT ---
function fillObservationTable(materialName) {
    const data = materialData[materialName];
    const tbody = document.querySelector("#obs-table tbody");
    tbody.innerHTML = `<tr>
        <td><strong>${materialName}</strong></td>
        <td>${data.maxLoad.toFixed(1)}</td>
        <td>${data.dispMaxLoad.toFixed(1)}</td>
        <td>${data.maxDepth.toFixed(1)}</td>
        <td>${data.forceMaxDepth.toFixed(1)}</td>
        <td>${data.contactDepth.toFixed(1)}</td>
        <td>${data.elasticDepth.toFixed(1)}</td>
    </tr>`;
}

function clearResultDisplay() {
    document.querySelector("#obs-table tbody").innerHTML = "";
    dom["graph-placeholder"].textContent = "Uploaded load-displacement graph will be shown here after final unload.";
    dom["graph-placeholder"].style.display = "block";
    dom["result-graph-image"].style.display = "none";
    dom["result-graph-image"].removeAttribute("src");
}

function showUploadedResultGraph(materialName) {
    const graphPath = materialGraphImages[materialName];
    if (!graphPath) {
        dom["graph-placeholder"].textContent = "No uploaded graph image is available for this material.";
        dom["graph-placeholder"].style.display = "block";
        dom["result-graph-image"].style.display = "none";
        return;
    }

    dom["graph-placeholder"].style.display = "none";
    dom["result-graph-image"].src = graphPath;
    dom["result-graph-image"].alt = `${materialName} uploaded load-displacement graph`;
    dom["result-graph-image"].style.display = "block";
}

function statusForState(snapshotState) {
    switch (snapshotState.state) {
        case 0: return "OFF";
        case 1: return "INITIALIZED - IDLE";
        case 2: return "MATERIAL SELECTED";
        case 3: return "SPECIMEN MOUNTED";
        case 4: return "HOLD COMPLETE";
        case 5: return "PARTIAL UNLOAD COMPLETE";
        case 6: return "EXPERIMENT COMPLETE";
        case 7: return "RESULTS DISPLAYED";
        default: return dom["out-status"].innerText || "READY";
    }
}

function snapshotState() {
    return {
        state,
        selectedMaterial,
        currentLoad,
        currentDepth,
        instructionKey: currentInstructionKey,
        doorOpenTarget,
        indenterEngaged,
        resultVisible: state === 7,
        status: dom["out-status"].innerText || statusForState({ state })
    };
}

function snapshotsAreSame(a, b) {
    if (!a || !b) {
        return false;
    }
    return a.state === b.state &&
        a.selectedMaterial === b.selectedMaterial &&
        Math.abs(a.currentLoad - b.currentLoad) < 0.001 &&
        Math.abs(a.currentDepth - b.currentDepth) < 0.001 &&
        a.instructionKey === b.instructionKey &&
        a.resultVisible === b.resultVisible;
}

function commitHistory() {
    if (isApplyingHistory) {
        return;
    }

    const snapshot = snapshotState();
    const currentSnapshot = undoStack[historyIndex];
    if (snapshotsAreSame(snapshot, currentSnapshot)) {
        updateHistoryButtons();
        return;
    }

    undoStack = undoStack.slice(0, historyIndex + 1);
    undoStack.push(snapshot);
    historyIndex = undoStack.length - 1;
    updateHistoryButtons();
}

function updateHistoryButtons() {
    if (!dom["btn-undo"] || !dom["btn-redo"]) {
        return;
    }
    dom["btn-undo"].disabled = historyIndex <= 0;
    dom["btn-redo"].disabled = historyIndex >= undoStack.length - 1;
}

function stopActiveSequence() {
    if (simTimerId) {
        clearInterval(simTimerId);
        simTimerId = null;
    }
    cameraTween = null;
    if (controls) {
        controls.enabled = true;
    }
}

function instructionKeyForSnapshot(snapshot) {
    if (snapshot.instructionKey) {
        return snapshot.instructionKey;
    }
    switch (snapshot.state) {
        case 0: return "initial";
        case 1: return "powerOn";
        case 2: return "selectMount";
        case 3: return "mounted";
        case 4: return "holdComplete";
        case 5: return "partialComplete";
        case 6: return "complete";
        case 7: return "results";
        default: return "initial";
    }
}

function tooltipForState(snapshot) {
    if (snapshot.state === 0) return "tt-power";
    if (snapshot.state === 1) return "tt-material";
    if (snapshot.state === 2) return "tt-drop";
    if (snapshot.state === 3) return "tt-start";
    if (snapshot.state === 4) return "tt-partial";
    if (snapshot.state === 5) return "tt-final";
    if (snapshot.state === 6) return "tt-graph";
    return null;
}

function cameraPoseForState(snapshotState) {
    if (snapshotState <= 0) {
        return { position: { x: 5.8, y: 3.25, z: 8.4 }, target: { x: 0, y: 0.05, z: 0 } };
    }
    if (snapshotState <= 2) {
        return { position: { x: 0.55, y: 0.78, z: 3.08 }, target: { x: 0, y: -0.78, z: 0.18 } };
    }
    return { position: { x: 2.7, y: 1.24, z: 4.05 }, target: { x: 0, y: -0.28, z: 0.16 } };
}

function restoreCameraForSnapshot(snapshot) {
    if (!camera || !controls) {
        return;
    }
    const pose = cameraPoseForState(snapshot.state);
    camera.position.set(pose.position.x, pose.position.y, pose.position.z);
    controls.target.set(pose.target.x, pose.target.y, pose.target.z);
    camera.lookAt(controls.target);
    controls.update();
}

function applySnapshot(snapshot, options = {}) {
    if (!snapshot) {
        return;
    }

    isApplyingHistory = true;
    stopActiveSequence();
    stopAudioPlayback();

    state = snapshot.state;
    selectedMaterial = snapshot.selectedMaterial;
    currentLoad = snapshot.currentLoad || 0;
    currentDepth = snapshot.currentDepth || 0;
    doorOpenTarget = typeof snapshot.doorOpenTarget === "number" ? snapshot.doorOpenTarget : (snapshot.state > 0 ? 1 : 0);
    if (snapshot.state === 0) {
        doorOpenTarget = 0;
    }
    doorOpenProgress = doorOpenTarget;
    setDoorProgress(doorOpenProgress);
    restoreCameraForSnapshot(snapshot);
    indenterEngaged = Boolean(snapshot.indenterEngaged);
    currentInstructionKey = instructionKeyForSnapshot(snapshot);

    document.querySelectorAll(".material-card").forEach((item) => {
        const materialName = item.getAttribute("data-mat");
        item.classList.toggle("selected", materialName === selectedMaterial && state >= 2);
    });

    const hasMountedSample = Boolean(selectedMaterial && state >= 3);
    sampleMesh.visible = hasMountedSample;
    if (selectedMaterial && materialData[selectedMaterial]) {
        updateSampleMaterial(selectedMaterial);
        if (sampleLabelPlane) { sampleLabelPlane.visible = hasMountedSample; }
        dom["out-mat"].innerText = selectedMaterial;
        dom["out-max-force"].innerText = `${materialData[selectedMaterial].maxLoad.toFixed(1)} \u00B5N`;
    } else {
        dom["out-mat"].innerText = "None";
        dom["out-max-force"].innerText = "--";
        if (sampleLabelPlane) { sampleLabelPlane.visible = false; }
    }

    resetSampleSurface();
    indentationMark.visible = false;
    setOutput(currentLoad, currentDepth);

    if (state >= 6 && selectedMaterial) {
        updateMechanicalOutputs(selectedMaterial);
    } else {
        clearMechanicalOutputs();
    }

    dom["out-status"].innerText = snapshot.status || statusForState(snapshot);
    dom["out-status"].style.color = "#0f0";

    refreshStepButtons();

    if (snapshot.resultVisible && selectedMaterial) {
        fillObservationTable(selectedMaterial);
        showUploadedResultGraph(selectedMaterial);
    } else {
        clearResultDisplay();
    }

    dom["instruction-text"].innerHTML = `<strong>${instructionLabel()}</strong><br>${localizedInstruction(currentInstructionKey)}`;

    const tooltipId = tooltipForState(snapshot);
    if (tooltipId) {
        showTooltip(tooltipId);
    } else {
        hideAllTooltips();
    }

    updateHistoryButtons();
    isApplyingHistory = false;

    if (options.speak) {
        speakInstruction(localizedInstruction(currentInstructionKey));
    }
}

function undoStep() {
    if (simTimerId) {
        applySnapshot(undoStack[historyIndex], { speak: true });
        return;
    }
    if (historyIndex <= 0) {
        updateHistoryButtons();
        return;
    }
    historyIndex -= 1;
    applySnapshot(undoStack[historyIndex], { speak: true });
}

function redoStep() {
    if (historyIndex >= undoStack.length - 1) {
        updateHistoryButtons();
        return;
    }
    historyIndex += 1;
    applySnapshot(undoStack[historyIndex], { speak: true });
}

// --- EXPERIMENT LOGIC ---
function stepPowerOn() {
    if (state > 0) {
        showWrongStepError("powerAlreadyOn");
        return;
    }

    selectedMaterial = null;
    document.querySelectorAll(".material-card").forEach((item) => item.classList.remove("selected"));
    sampleMesh.visible = false;
    if (sampleLabelPlane) { sampleLabelPlane.visible = false; }
    dom["out-mat"].innerText = "None";
    dom["out-max-force"].innerText = "--";

    state = 1;
    doorOpenTarget = 1;
    dom["out-status"].innerText = "INITIALIZED - IDLE";
    dom["out-status"].style.color = "#0f0";
    refreshStepButtons();
    updateInstruction("powerOn");
    showTooltip("tt-material");
    animateCameraTo({ x: 0.55, y: 0.78, z: 3.08 }, { x: 0, y: -0.78, z: 0.18 }, 1850);
    commitHistory();
}

function stepStartIndent() {
    if (state !== 3) {
        if (state < 1) {
            showWrongStepError("machineOff");
        } else if (state < 3) {
            showWrongStepError("loadSpecimen");
        } else {
            showWrongStepError("alreadyStarted");
        }
        return;
    }

    if (isHindiNarrationPlaying()) {
        showWrongStepError("waitForAudio");
        return;
    }

    state = 4;
    indenterEngaged = true;
    refreshStepButtons();
    hideAllTooltips();

    const loadingPoints = createLoadingPoints(selectedMaterial, 100);
    const holdPoints = createHoldPoints(selectedMaterial, 52);

    dom["out-status"].innerText = "LOADING...";
    updateInstruction("loading", { silent: true });
    animateCameraTo({ x: 2.25, y: 0.62, z: 3.35 }, { x: 0, y: -0.42, z: 0.17 }, 650);

    runPointSequence(loadingPoints, 2300, () => {
        dom["out-status"].innerText = "HOLDING STAGE...";
        updateInstruction("holding", { silent: true });
        runPointSequence(holdPoints, 1700, () => {
            // No spreadsheet reading exists for the hold phase, so keep the last known loading value.
            const data = materialData[selectedMaterial];
            setOutput(data.maxLoad, data.dispMaxLoad);
            dom["out-status"].innerText = "HOLD COMPLETE";
            updateInstruction("holdComplete");
            refreshStepButtons();
            enableStepControl("btn-partial", "tt-partial", 4);
            commitHistory();
        });
    });
}

function stepPartialUnload() {
    if (state !== 4) {
        showWrongStepError("partialUnavailable");
        return;
    }

    if (isHindiNarrationPlaying()) {
        showWrongStepError("waitForAudio");
        return;
    }

    state = 5;
    refreshStepButtons();
    hideAllTooltips();

    const points = createLoadOnlyUnloadPoints(currentLoad, currentLoad, currentDepth, 60);

    dom["out-status"].innerText = "PARTIAL UNLOADING...";
    updateInstruction("partial", { silent: true });

    runPointSequence(points, 1500, () => {
        dom["out-status"].innerText = "PARTIAL UNLOAD COMPLETE";
        updateInstruction("partialComplete");
        refreshStepButtons();
        enableStepControl("btn-final", "tt-final", 5);
        commitHistory();
    });
}

function stepFinalUnload() {
    if (state !== 5) {
        showWrongStepError("finalUnavailable");
        return;
    }

    if (isHindiNarrationPlaying()) {
        showWrongStepError("waitForAudio");
        return;
    }

    state = 6;
    refreshStepButtons();
    hideAllTooltips();

    const data = materialData[selectedMaterial];
    const points = createLoadOnlyUnloadPoints(currentLoad, currentLoad, currentDepth, 90);

    dom["out-status"].innerText = "FINAL UNLOADING...";
    updateInstruction("final", { silent: true });

    runPointSequence(points, 1850, () => {
        setOutput(0, data.contactDepth);
        indenterEngaged = false;
        updateMechanicalOutputs(selectedMaterial);
        dom["out-status"].innerText = "EXPERIMENT COMPLETE";
        updateInstruction("complete");
        refreshStepButtons();
        enableStepControl("btn-graph", "tt-graph", 6);
        commitHistory();
    });
}

function stepShowGraph() {
    if (state !== 6) {
        showWrongStepError("wrongStep");
        return;
    }

    if (isHindiNarrationPlaying()) {
        showWrongStepError("waitForAudio");
        return;
    }

    state = 7;
    hideAllTooltips();
    updateInstruction("results");
    refreshStepButtons();
    dom["out-status"].innerText = "RESULTS DISPLAYED";

    fillObservationTable(selectedMaterial);
    showUploadedResultGraph(selectedMaterial);
    commitHistory();
}

function resetExperiment() {
    if (simTimerId) {
        clearInterval(simTimerId);
        simTimerId = null;
    }
    stopAudioPlayback();

    state = 0;
    selectedMaterial = null;
    currentLoad = 0;
    currentDepth = 0;
    doorOpenTarget = 0;
    doorOpenProgress = 0;
    setDoorProgress(doorOpenProgress);
    indenterEngaged = false;

    document.querySelectorAll(".material-card").forEach((item) => item.classList.remove("selected"));
    sampleMesh.visible = false;
    if (sampleLabelPlane) { sampleLabelPlane.visible = false; }
    indentationMark.visible = false;
    resetSampleSurface();
    indenterMovingGroup.position.y = indenterIdleY;

    refreshStepButtons();
    dom["out-status"].innerText = "OFF";
    dom["out-status"].style.color = "#0f0";
    dom["out-mat"].innerText = "None";
    dom["out-max-force"].innerText = "--";
    clearMechanicalOutputs();
    setOutput(0, 0);

    clearResultDisplay();

    currentInstructionKey = "initial";
    dom["instruction-text"].innerHTML = `<strong>${instructionLabel()}</strong><br>${localizedInstruction("initial")}`;
    speakInstruction(localizedInstruction("initial"));
    showTooltip("tt-power");
    animateCameraTo({ x: 5.8, y: 3.25, z: 8.4 }, { x: 0, y: 0.05, z: 0 }, 1300);
    commitHistory();
}

// --- GRAPH DRAWING REMOVED: uploaded graph images are used instead. ---
// The result panel displays the uploaded UHMWPE load-displacement images.

// --- BOOTSTRAP ---
function bindControls() {
    dom["btn-audio"].addEventListener("click", toggleAudio);
    dom["language-select"].addEventListener("change", (event) => {
        setLanguage(event.target.value);
    });
    dom["btn-power"].addEventListener("click", stepPowerOn);
    dom["btn-start"].addEventListener("click", stepStartIndent);
    dom["btn-partial"].addEventListener("click", stepPartialUnload);
    dom["btn-final"].addEventListener("click", stepFinalUnload);
    dom["btn-graph"].addEventListener("click", stepShowGraph);
    dom["btn-reset"].addEventListener("click", resetExperiment);
    dom["btn-undo"].addEventListener("click", undoStep);
    dom["btn-redo"].addEventListener("click", redoStep);
    dom["btn-error-ok"].addEventListener("click", () => {
        dom["error-modal"].style.display = "none";
    });
}

window.addEventListener("load", () => {
    cacheDom();
    bindControls();
    setupDragAndDrop();
    init3D();
    loadVoices();
    if ("speechSynthesis" in window) {
        window.speechSynthesis.onvoiceschanged = loadVoices;
    }
    currentInstructionKey = "initial";
    dom["instruction-text"].innerHTML = `<strong>${instructionLabel()}</strong><br>${localizedInstruction("initial")}`;
    refreshStepButtons();
    showTooltip("tt-power");
    commitHistory();
    setTimeout(() => {
        if (state === 0 && audioEnabled) {
            speakInstruction(localizedInstruction("initial"));
        }
    }, 350);
});
