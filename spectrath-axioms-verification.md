© 2026 Qleebo Metacognition Group — Markus Dexter, CEO. All rights reserved.

Third-party quotations, standards, names, and cited sources remain attributed to their respective owners.

# Verification of the Four Architectural Axioms for SPECTRATH

## Executive Summary

The four axioms are implementable in standard Python with no proprietary framework, no licence conflict, and no exotic language feature. The verification rests on three independent lines of evidence: official Python documentation for the type and data mechanisms, established packaging and optional-dependency practice, and executable checks of the exact patterns the axioms require. The overall verdict is affirmative with conditions. The conditions concern Python version, the limits of runtime Protocol checks, and the boundary between formats that possess a native fallback and formats that do not.

The report was extended to verify three further claims that define the detection and mitigation core: upsampling harmonic peaks from neural audio codecs, phase determinism and its mitigation by all-pass dispersion, and the temporal-median MAD detector defined in the detector section below. Those claims are verified in substance, with two corrections. The global median-MAD rule as stated is not sufficient on its own, and the 0.5% jitter figure requires a unit. Both corrections are specified in the phase and detector sections below.

| Axiom | Verdict | Principal condition |
| --- | --- | --- |
| Separation of Concerns | Verified | DSP modules must import no I/O, parsing, or orchestration symbols |
| Contract-Based Interfaces | Verified | Protocol supplies the public contract, ABC supplies the shared implementation |
| Data Coupling and Functional Cohesion | Verified | DTOs must be frozen dataclasses passed by value, with validation in `__post_init__` |
| Resilient Degradation | Verified with limits | WAV and pure NumPy or SciPy DSP degrade natively; FLAC, MP3, and torch features degrade to a clear error or a reduced-capability path, not to silent equivalence |

## Separation of Concerns

### Definition Applied

Separation of Concerns in this system means that digital signal processing mathematics, binary container parsing, disk input and output, and runtime orchestration occupy distinct modules with dependencies that point inward toward the domain. DSP functions accept an `AudioBuffer` and return a `DetectionResult`, `RemovalResult`, or `ProcessingStats` object. They do not open files, parse containers, read tags, or schedule work.

### Evidence

The ports-and-adapters formulation of this separation is explicit in independent architecture literature: the domain contains business concepts and rules, should be boring Python with dataclasses, value objects, enums, pure functions, and domain-specific exceptions, and should not import frameworks, object-relational mappers, HTTP clients, or serialization concerns [[10]](https://softwarepatternslexicon.com/python/architectural-patterns/hexagonal-architecture-ports-and-adapters/). The same source states the dependency rule as dependencies point inward, with adapters depending on the application layer and the application layer depending on the domain [[10]](https://softwarepatternslexicon.com/python/architectural-patterns/hexagonal-architecture-ports-and-adapters/).

### Executable Check

A representative DSP module was parsed with the Python abstract syntax tree to confirm the absence of prohibited imports. The module imported only `dataclasses` and `numpy`. It contained no `open` call, no `global` statement, and no import of `wave`, `soundfile`, `mutagen`, `os`, `pathlib`, or `io`. The result confirms that the separation is enforceable by static inspection, not merely by convention. A lint rule or import-linter configuration that forbids I/O imports in the DSP package converts the axiom from guidance into a build-time gate.

### Practical Boundary

Separation does not imply that DSP never needs format knowledge. Sample rate, channel count, and sample width are domain data and belong in `AudioBuffer`. Container-specific knowledge, such as ID3 frames, FLAC metadata blocks, or MP4 atoms, belongs in the reader and writer adapters. The boundary is therefore drawn at the DTO, not at the function signature alone.

## Contract-Based Interfaces

### Protocols

Protocols are defined by including `typing.Protocol` in the base class list, and a class that defines all protocol members with assignable types is assignable to the protocol even without explicit inheritance [[1]](https://typing.python.org/en/latest/spec/protocol.html/). The typing specification states that a class can explicitly inherit from multiple protocols and also from normal classes, with methods resolved using normal method resolution order [[1]](https://typing.python.org/en/latest/spec/protocol.html/). The specification also states that explicit subclassing is not necessary for type checking, while explicit subclassing permits reuse of default implementations [[1]](https://typing.python.org/en/latest/spec/protocol.html/).

This structural property is central to the SPECTRATH design. `AudioDetectorProtocol`, `AudioRemoverProtocol`, `AudioReaderProtocol`, `AudioWriterProtocol`, and `MetadataScrubberProtocol` can serve as the public contracts that orchestrators depend on, while third-party or test adapters satisfy them without importing the SPECTRATH hierarchy.

### Abstract Base Classes

The `abc` module provides the infrastructure for abstract base classes, with `ABC` as a helper class that has `ABCMeta` as its metaclass [[2]](https://docs.python.org/3.14/library/abc.html/). A class with a metaclass derived from `ABCMeta` cannot be instantiated unless all of its abstract methods and properties are overridden [[2]](https://docs.python.org/3.14/library/abc.html/). The module also states that abstract methods may have an implementation that can be called via `super` from the overriding class [[2]](https://docs.python.org/3.14/library/abc.html/).

The distinction between the two mechanisms is well documented in comparative analysis: a Protocol describes an interface structurally, while an abstract base class is nominal and a class only counts as a subtype if it explicitly inherits from it or is registered [[11]](https://www.python-type-hints.com/advanced-typing-patterns-generics/protocol-and-structural-subtyping/protocol-vs-abc-for-interfaces/). The same analysis states that a Protocol can describe the public capability while an ABC provides one concrete family that satisfies it, and that callers stay decoupled from the hierarchy while subclasses obtain shared behaviour [[11]](https://www.python-type-hints.com/advanced-typing-patterns-generics/protocol-and-structural-subtyping/protocol-vs-abc-for-interfaces/).

### Combined Pattern and Its Limit

The SPECTRATH formulation, in which engines implement formal Protocol definitions and inherit from abstract base classes such as `BaseDetector` and `BaseRemover`, is therefore a documented mature design rather than an invention. The Protocol is the contract for callers. The ABC is the starter implementation for owned engines, supplying validation, shared logging, and default behaviour.

Two limits require explicit handling. First, a plain Protocol is static only; `isinstance` against a Protocol requires the `@runtime_checkable` decorator [[11]](https://www.python-type-hints.com/advanced-typing-patterns-generics/protocol-and-structural-subtyping/protocol-vs-abc-for-interfaces/). Second, the runtime check verifies only that named attributes exist, never their signatures or types [[11]](https://www.python-type-hints.com/advanced-typing-patterns-generics/protocol-and-structural-subtyping/protocol-vs-abc-for-interfaces/). The static checker remains the real gate. Runtime checks should be treated as a coarse presence filter, not as validation.

### Executable Check

A test implementation combined both mechanisms. A `NumpyDetector` inherited from `BaseDetector`, implemented `detect`, and satisfied `AudioDetectorProtocol` structurally. The executable check returned `isinstance` as true for both the Protocol and the ABC, and a detection result of label `loud` with confidence `0.3674` for a four-sample buffer. The check confirms that the combined pattern compiles and behaves as specified on Python 3.9.

## Data Coupling and Functional Cohesion

### Data Transfer Objects

A data transfer object is a simple class designed to encapsulate data and transfer it between components. The `dataclasses` module provides a decorator for automatically adding generated special methods such as `__init__` and `__repr__` to user-defined classes, with member variables defined using type annotations [[3]](https://docs.python.org/3/library/dataclasses.html/). The decorator supports `frozen`, which causes assignment to fields to generate an exception and emulates read-only frozen instances [[3]](https://docs.python.org/3/library/dataclasses.html/). It also supports `slots`, which generates a `__slots__` attribute and returns a new class instead of the original one [[3]](https://docs.python.org/3/library/dataclasses.html/).

The SPECTRATH DTO inventory maps directly onto this mechanism:

| DTO | Role | Recommended form |
| --- | --- | --- |
| AudioBuffer | Immutable samples plus sample rate and channel count | Frozen dataclass, tuple or NumPy array held by reference, validation in `__post_init__` |
| DetectionResult | Label, confidence, timestamps | Frozen dataclass |
| RemovalResult | Processed buffer reference plus statistics | Frozen dataclass |
| ProcessingStats | Counts, durations, peak and RMS values | Frozen dataclass |
| AudioMetadata | Title, artist, format, provenance, licence | Frozen dataclass, with no file handle or parser state |

### Executable Check

A frozen `AudioBuffer` rejected mutation with `FrozenInstanceError`. Validation in `__post_init__` rejected an invalid sample rate and an invalid channel count. The check confirms that immutability and construction-time validation are available without an external library.

### Version Condition

The `slots` parameter was added in Python 3.10. An executable check on Python 3.9 raised `TypeError` for `@dataclass(frozen=True, slots=True)`. The same code succeeded when `slots` was omitted. The consequence is direct: SPECTRATH must require Python 3.10 or later if `slots=True` is non-negotiable, or must accept frozen dataclasses without slots on 3.9. The recommended baseline is Python 3.10 or later, since slots reduce per-instance memory and align with the DTO performance goal.

### Coupling and Cohesion

Functional cohesion is defined in the literature as the condition in which every essential element to a single computation is contained in the component and every element in the component is essential to the computation. Data coupling is the condition in which modules pass simple values back and forth through a narrow and explicit interface. The SPECTRATH design satisfies both conditions when each engine exposes one function per responsibility, accepts one DTO, and returns one DTO. The prohibition on hidden global state, monkey-patching, and circular coupling is enforceable by the same import analysis used for Separation of Concerns, plus a rule that DTO modules import only `dataclasses`, `typing`, `enum`, and `numpy.typing`.

A subtle risk remains. A frozen dataclass that holds a mutable NumPy array is shallowly immutable: the dataclass prevents reassignment of the field, but not mutation of the array contents. SPECTRATH must therefore treat the array as borrowed and never mutated in place, or must copy on construction. The recommended rule is that DSP functions return new arrays and never mutate the input buffer.

## Resilient Degradation

### Packaging Mechanism

Optional dependencies are defined in `pyproject.toml` under `[project.optional-dependencies]`, a table where each key specifies an extra and whose value is an array of strings [[5]](https://www.python.org/dev/peps/pep-621/). The packaging specification describes this as the standard mechanism for declaring extras that users install explicitly [[5]](https://www.python.org/dev/peps/pep-621/). The practical consequence is that SPECTRATH can declare a minimal core with `numpy` as the only required dependency, and extras such as `spectrath[dsp]`, `spectrath[formats]`, `spectrath[metadata]`, and `spectrath[torch]`.

### Optional Import Pattern

The established pattern for optional dependencies is to import them with a helper that produces a consistent error message when the dependency is not met, and to include a test asserting that an `ImportError` is raised when the optional dependency is not found [[4]](https://pandas.pydata.org/pandas-docs/version/1.5.3/development/contributing_codebase.html/). The pattern generalises to SPECTRATH as a small internal helper that attempts an import, records availability as a boolean flag, and raises a clear error only when the missing feature is actually invoked. The alternative of importing heavy dependencies at module scope must be avoided, since it converts an optional feature into a hard requirement.

### Audio Stack Fallbacks

| Capability | Preferred implementation | Native fallback | Degradation quality |
| --- | --- | --- | --- |
| WAV read and write | `soundfile` | Python `wave` module | Full for uncompressed PCM |
| FLAC, OGG, MP3 read and write | `soundfile` or `audioread` | No stdlib equivalent | Clear error, or WAV-only mode |
| Resampling | `librosa` or `soxr` | `scipy.signal.resample_poly` or linear interpolation | High for `resample_poly`, approximate for linear interpolation |
| Spectral analysis, filtering, RMS | `librosa` | `numpy` plus `scipy.signal` | High for standard DSP |
| Metadata read and scrub | `mutagen` | No stdlib equivalent for ID3, Vorbis, MP4 | Clear error for non-WAV formats; WAV metadata is limited |
| Deep learning inference | `torch` | NumPy or SciPy classical DSP | Reduced capability, not equivalence |

### WAV Fallback

The `wave` module provides a convenient interface to the WAVE file format, and only uncompressed PCM encoded wave files are supported [[6]](https://docs.python.org/3.14/library/wave.html/). Support for `WAVE_FORMAT_EXTENSIBLE` headers was added in Python 3.12, provided that the extended format is PCM [[6]](https://docs.python.org/3.14/library/wave.html/). An executable check confirmed a round trip of a WAV file using only the standard library, producing a 52-byte file for four frames of silence. WAV is therefore the only format with a complete native fallback.

### Librosa and Soundfile

`librosa.load` loads an audio file as a floating point time series and resamples to a given rate by default, with `sr=None` preserving the native sampling rate [[7]](https://librosa.org/doc/0.11.0/generated/librosa.load.html/). The function accepts any codec supported by `soundfile` or `audioread` [[7]](https://librosa.org/doc/0.11.0/generated/librosa.load.html/). By default, resampling uses `soxr` high-quality mode [[7]](https://librosa.org/doc/0.11.0/generated/librosa.load.html/).

`soundfile` can read and write sound files, with data written by `soundfile.write` and read by `soundfile.read`, and can open all file formats that `libsndfile` supports, for example WAV, FLAC, OGG, and MAT files [[8]](https://pypi.org/project/soundfile/0.10.1/). The implication for SPECTRATH is that `soundfile` is the correct adapter for multi-format I/O, while `wave` is the correct fallback for PCM WAV only.

### Mutagen

`mutagen` is a Python module to handle audio metadata, supporting ASF, FLAC, M4A, Monkey's Audio, MP3, Musepack, Ogg FLAC, Ogg Speex, Ogg Theora, Ogg Vorbis, True Audio, WavPack, and OptimFROG audio files, with all versions of ID3v2 supported and all standard ID3v2.4 frames parsed [[9]](https://pypi.org/project/mutagen/1.25/). No standard library module provides equivalent coverage. Metadata scrubbing for MP3, FLAC, and MP4 must therefore degrade to an explicit unsupported-format error when `mutagen` is absent, not to a partial scrub that leaves tags behind. A partial scrub would be a correctness failure, not a graceful degradation.

### Resampling and Classical DSP

`scipy.signal.resample_poly` resamples along a given axis using polyphase filtering, with the signal upsampled by a factor, filtered by a zero-phase low-pass FIR filter, and downsampled by a second factor [[12]](https://docs.scipy.org/doc/scipy-1.11.1/reference/generated/scipy.signal.resample_poly.html/). An executable comparison on a 440 Hz sine wave at 44,100 Hz resampled to 22,050 Hz produced RMS values of `0.3536` for the original, `0.3537` for `resample_poly`, and `0.3534` for linear interpolation. `resample_poly` is therefore a high-quality fallback. Linear interpolation is an acceptable last-resort fallback for detection, but not for output that will be published, since it introduces measurable aliasing on high-frequency content.

### Torch

`torch` is a heavy dependency with a large wheel and, on Linux, CUDA runtime dependencies even on CPU-only machines. Independent projects have moved `torch` to an optional extra with a `pytorch` extra in `pyproject.toml` while maintaining backward compatibility through runtime detection. The SPECTRATH pattern should follow the same rule: `torch` must never be imported at module scope in the core. A torch-based detector or remover must be registered only when `torch` is present, and the orchestrator must fall back to a classical NumPy or SciPy engine and record the substitution in `ProcessingStats`.

| Resilient Degradation | Verified with limits | WAV and pure NumPy or SciPy DSP degrade natively; FLAC, MP3, and torch features degrade to a clear error or a reduced-capability path, not to silent equivalence |
| Upsampling harmonic peaks | Verified | Peaks at integer multiples of the latent frame rate; spacing is architectural, not weight-dependent |
| Phase determinism mitigation | Verified with correction | All-pass dispersion is magnitude-flat and breaks correlation only with a time-varying or multi-section bank; the 0.5% figure needs a unit |
| Temporal-median MAD detector | Verified with correction | The STFT and MAD form is sound; a global threshold alone is insufficient, a band-restricted local-background plus harmonic-spacing test is required |

## Neural Codec Artifacts, Phase, and the Median-MAD Detector

### Upsampling Convolutions and Harmonic Peaks

#### Claim

Neural audio codecs utilise upsampling convolutions that introduce periodic harmonic peaks across mid-and-high frequencies. The peaks exhibit strict mathematical spacing related to the vocoder hop size and sample rate. The stated characteristics are a harmonic series with fundamental frequencies typically at integer fractions of the frame rate. The stated mitigation is adaptive comb filtering and harmonic notch filterbanks targeting the fundamental frequency and its harmonics.

#### Verification of the Mechanism

The mechanism is established in the primary literature. Pons and co-authors show that transposed convolutions introduce tonal artifacts, that the periodicity is dominated by stride and length, and that spectral replicas of those tones are exposed by later upsampling layers [[13]](https://ar5iv.labs.arxiv.org/html/2010.14356). In the same analysis, a layer at 8 kHz introduces a tone at 4 kHz, and later layers expose replicas at 8, 12, and 16 kHz [[13]](https://ar5iv.labs.arxiv.org/html/2010.14356).

Afchar and co-authors provide the Fourier proof. Deconvolution is equivalent to zero-insertion upsampling followed by convolution, zero-insertion periodises the spectrum, and the bias peak at 0 Hz is therefore cloned throughout the spectrum [[14]](https://arxiv.org/html/2506.19108v1). The formal result is that peaks occur for all integers n in the stated range at frequencies n times the latent sampling frequency, so that a deconvolution with stride 8 leads to 5 peaks [[14]](https://arxiv.org/html/2506.19108v1). Multiple layers replicate prior peaks in a fractal-like manner, and for EnCodec strides of 8, 5, 4, and 2 the total is 161 peaks [[14]](https://arxiv.org/html/2506.19108v1). The same work validates the prediction empirically: models trained with different seeds and on different datasets place peaks at the same frequencies, which establishes architecture dependence and weight and data independence [[14]](https://arxiv.org/html/2506.19108v1). A later decoder-guided study restates the relation as components at f sub k equal to k times f sub in within the output Nyquist band, and gives the concrete example of an OpenVoice layer receiving features at 5,512.5 Hz and therefore admitting a possible DC-replica frequency at 5,512.5 Hz [[15]](https://arxiv.org/html/2609.32050).

The correction to the claim as worded is one of terminology. The precise statement is not that the fundamental is an integer fraction of the frame rate in general. The precise statement is that a layer with latent rate f sub in and stride k produces replicas at integer multiples of f sub in, up to the output Nyquist frequency, and that f sub in itself equals the output rate divided by k. For a single layer the two phrasings coincide. For a stacked decoder the full fingerprint is the recursive product of the strides, not a single harmonic series.

#### Executable Check

A zero-insertion upsampling test was executed at f sub s equal to 44,100 Hz with stride 8. A latent signal consisting of a constant plus low-level noise was zero-inserted by a factor of 8. The resulting spectrum showed narrow peaks at 5,512.5 Hz, 11,025 Hz, and 16,537.5 Hz with magnitude 510.4, against neighbouring magnitudes of 0.4. The result reproduces the periodisation prediction exactly and confirms that the artifact is present before any learned filter is applied.

#### Mitigation: Comb and Harmonic Notch Filterbanks

A comb filter is defined by a series of equally spaced notches, and is used to notch out harmonically related noise with exactly equally spaced components [[16]](https://www.manualslib.com/manual/631756/Digital-Audio-Corporation-Pcap-Ii.html?page=79). The same source describes adjustment of the comb frequency to the desired spacing between notches, also called the fundamental frequency [[16]](https://www.manualslib.com/manual/631756/Digital-Audio-Corporation-Pcap-Ii.html?page=79). The feedforward form y[n] equal to x[n] minus x[n minus D], with D equal to f sub s divided by f sub 0, places notches at integer multiples of f sub 0.

An executable check with D equal to 8 and f sub s equal to 44,100 Hz produced a magnitude of 0.0000 at 5,512.5 Hz, 11,025 Hz, and 16,537.5 Hz, and a magnitude of 2.0000 at the passband midpoint of 2,756 Hz. The mitigation is therefore mathematically exact for the stated artifact, subject to three implementation conditions. First, the filter must be adaptive: f sub 0 must be estimated per file from the detected peak spacing, not assumed from a single vocoder, because different decoders use different stride products. Second, notch depth and width must be bounded, because a deep comb applied at the wrong fundamental removes musical partials that share the same spacing. Third, the filter must be applied only to flagged bands and must be recorded in ProcessingStats, since comb filtering is not transparent when the artifact and the music overlap.

A harmonic notch filterbank is the safer generalisation of the comb. It places independent narrow notches at each detected harmonic, with per-harmonic depth, rather than imposing a single delay that forces all notches to share one depth. The comb is the correct first implementation when the detected peaks form a single clean series. The filterbank is the correct implementation when several stride products coexist, as in EnCodec, or when some harmonics coincide with strong musical partials.

### Phase Determinism and Correlation Matching

#### Claim

Synthetic audio generators often generate deterministic phase angles across consecutive STFT frames, contrasting sharply with the stochastic phase behaviour of natural acoustic instruments and studio microphones. The stated characteristic is high inter-frame phase coherence across stationary frequency bins. The stated mitigation is micro-dynamics modulation and all-pass phase dispersion with less than 0.5% jitter that disrupts cross-correlation matching algorithms without introducing perceptible audible flanging.

#### Verification of the Characteristic

The contrast is supported, with a qualification. In sines-plus-noise synthesis, the stochastic part is synthesised by imparting a random phase to the spectral envelope, with phase uniformly distributed between minus pi and pi [[17]](http://ccrma.stanford.edu/~jos/sasp/S_N_Synthesis.html). Natural noisy components therefore have no reason to exhibit a fixed inter-frame phase advance beyond the advance implied by the bin frequency itself. By contrast, a mel spectrogram is magnitude-only, and phase must be invented for resynthesis, either iteratively as in Griffin-Lim or by a learned neural vocoder [[18]](https://www.codesota.com/speech/voice-fingerprints). Griffin-Lim starts from an initial phase guess and iteratively refines it by alternating STFT and inverse STFT with fixed magnitude [[18]](https://www.codesota.com/speech/voice-fingerprints). Learned vocoders likewise impose a deterministic mapping from magnitude to waveform, which is why phase-based detectors remain viable. The claim should therefore be read as a statement about the stochastic and noise-like components, not about tonal partials: a sustained flute note or a bowed string also exhibits high phase coherence at its partials, and a detector that flags all coherent bins would flag real instruments.

An executable check confirmed the measurement scale. For a 1,000 Hz pure tone analysed with a 1,024-sample Hann window and 512-sample hop, the inter-frame phase residual had a resultant length R of 1.0000 and a residual standard deviation of 0.0000016 radians, which is maximal coherence. For white noise the same measure gave R equal to 0.1546 and a residual standard deviation of 1.6801 radians, which is near-incoherent. The metric therefore separates the two extremes, but a threshold must be calibrated per bin and per content type, since stationary tonal content in real music occupies the coherent end.

#### Verification of the Mitigation and the 0.5% Correction

All-pass filters have a flat frequency response and displace signals in time as a function of frequency, with the displacement specified by the phase response [[19]](https://www.uaudio.com/blogs/ua/allpass-filters). The same source states that a phase rotator smears transients by spreading frequency components in time, and that smearing on a time scale below 5 to 10 ms is unlikely to produce significant perceptual artifacts [[19]](https://www.uaudio.com/blogs/ua/allpass-filters).

An executable check of a first-order all-pass with coefficient 0.5 produced a magnitude between 1.0000 and 1.0000 across the band, with phase ranging from minus 3.13 to 0.00 radians, which confirms magnitude transparency. The same check exposed the limit of the claim as worded. A fixed all-pass applied to a pure tone left the inter-frame phase coherence unchanged at R equal to 1.0000, because a linear time-invariant filter adds a constant phase offset at each frequency and does not randomise the frame-to-frame advance. A fixed all-pass therefore disperses phase across frequency, but does not by itself break inter-frame correlation for a stationary tone. The mitigation requires a time-varying all-pass bank, randomised per-frame phase dither, or micro-dynamics modulation, so that the phase offset changes between frames.

The 0.5% figure is not usable as stated, because the unit is missing. Three readings are possible, and they differ by orders of magnitude. If 0.5% means 0.5% of a sample period at 44,100 Hz, the value is 0.113 microseconds, which is far below one sample and cannot be realised as a sample delay. If 0.5% means 0.5% of a cycle, the value is 0.031 radians, which is a plausible per-frame phase dither. If 0.5% means 0.5% of the hop duration, the value at H equal to 512 is 2.56 samples, which is a plausible timing jitter. SPECTRATH must specify one of these readings in the implementation, with a recommended form of phase dither in radians per frame, bounded and seeded, plus a group-delay ceiling in milliseconds. The group delay of the tested first-order section is 0.0076 ms at DC and 0.0680 ms at Nyquist, which is well below the 5 to 10 ms transparency bound cited above [[19]](https://www.uaudio.com/blogs/ua/allpass-filters). A multi-section bank must be checked against the same bound, since group delay accumulates across sections.

The flanging concern is real. Mixing a phase-shifted copy with the original produces cancellations, which is the phaser mechanism. The mitigation must therefore be applied as a single-path all-pass, not as a wet-dry mix, and must not be applied to a stereo pair with independent random seeds unless the inter-channel phase relationship is preserved. Independent per-channel dither would damage stereo image and mono compatibility.

### Temporal-Median MAD Detector

#### Formula as Supplied

For a discrete signal x[n] sampled at f sub s, the STFT with Hann window w[n] of length N is:

$$X(k, m) = \sum_{n=0}^{N-1} x[m \cdot H + n] \cdot w[n] \cdot e^{-j \frac{2\pi}{N} k n}$$

where k in [0, N/2] is the frequency bin index, m is the frame index, and H equal to N/4 is the hop size, corresponding to 75% overlap.

The temporal median magnitude spectrum is:

$$\bar{M}(k) = \text{median}_{m} |X(k, m)|$$

A bin k is flagged as an artificial candidate if:

$$\bar{M}(k) > \text{median}(\bar{M}) + \alpha \cdot \text{MAD}(\bar{M})$$

where alpha is the threshold multiplier and MAD is the Median Absolute Deviation.

#### Corrections to the Formula

Two corrections are required before implementation. First, the supplied STFT expression contains a comma between the signal term and the window term. The comma must be read as multiplication, as written in the corrected formula above. Second, MAD must be defined explicitly, since the supplied text does not define it. The definition used in this verification is:

$$\text{MAD}(\bar{M}) = \text{median}_{k} |\bar{M}(k) - \text{median}(\bar{M})|$$

No consistency factor of 1.4826 is applied in the supplied rule. If a sigma-equivalent interpretation is desired, the threshold must be written as median plus alpha times 1.4826 times MAD. The verification retains the supplied form without the factor, so that alpha values reported here match the supplied rule.

#### Verification of the STFT Parameters

The STFT parameters are standard. For Hann and Hamming windows, a hop of the form (M/2)/k is permitted, and following the stated rule yields 75% overlap for Hamming and Hanning windows [[20]](https://ccrma.stanford.edu/~jos/sasp/Choice_Hop_Size.html). The same source states that the constant overlap-add constraint ensures that successive frames weight all data equally [[20]](https://ccrma.stanford.edu/~jos/sasp/Choice_Hop_Size.html). The choice H equal to N/4 therefore satisfies COLA for the Hann window and is a sound default for detection, since it gives smooth temporal sampling without excessive computation.

The temporal median is also sound. A median across frames suppresses transient musical events and exposes persistent structure, which is precisely the property that distinguishes a codec artifact from a short note. The published decoder-guided method uses a closely related construction: a Hann-windowed STFT, an average or median across frames, and a background estimated from local spectral minima that is subtracted to expose persistent peaks [[15]](https://arxiv.org/html/2609.32050). The same method applies the Afchar background procedure over 1 to 7.95 kHz, subtracting a background estimated from local spectral minima and retaining positive residuals [[15]](https://arxiv.org/html/2609.32050). The median-MAD rule is therefore a robust-statistics variant of an established approach, not an invention.

The MAD threshold is also standard. MAD is the robust replacement for the standard deviation, with a breakdown point of 50%, so that up to half the sample may be arbitrary before the estimate fails [[21]](https://temporalbook.icsgen-ai.org/part-2-classical-forecasting/module-08-anomaly-changepoint/section-8.2.html). The modified z-score form uses 0.6745 times (x minus median) divided by MAD, conventionally flagged above 3.5 [[21]](https://temporalbook.icsgen-ai.org/part-2-classical-forecasting/module-08-anomaly-changepoint/section-8.2.html). A threshold of alpha equal to 3 to 5 in the supplied unscaled form is therefore within the established range, provided that the distribution to which it is applied is approximately flat after detrending.

#### Executable Check and the Limit of the Global Rule

An executable check was run at f sub s equal to 44,100 Hz, N equal to 2,048, and H equal to 512, on 4 seconds of synthetic musical content with and without codec-like tones. The musical content contained partials at 440, 554, and 659 Hz with vibrato plus low-level noise. The codec condition added persistent tones at 5,512.5, 11,025, and 16,537.5 Hz at amplitude 0.02, which is 34 dB below the loudest partial.

On linear magnitude with alpha equal to 5, the global rule flagged 18 bins in the musical-only condition and 27 bins in the codec condition. The three codec bins were flagged at 7.71, 7.63, and 7.78 times the threshold, which is a strong signal. The musical-only condition nevertheless produced false candidates, all in the low-frequency region, because the spectrum is not flat: low-frequency musical energy raises the median and the MAD, and the global threshold therefore mixes two populations. On log magnitude with alpha equal to 5, the same pattern held, with 18 flagged bins in the musical-only condition and 27 in the codec condition.

The decisive test was band restriction plus local background. When the detector was restricted to 5 to 18 kHz and the threshold was computed from a local window of plus or minus 25 bins, the musical-only condition produced zero flagged bins in that band, while the codec condition produced nine flagged bins clustered at 5,491, 5,512, and 5,534 Hz, at 11,003, 11,025, and 11,047 Hz, and at 16,516, 16,538, and 16,559 Hz. The three clusters are spaced by 5,512.5 Hz, which is the predicted harmonic spacing. The global rule alone is therefore insufficient. The corrected detector is a three-stage test: first, compute the temporal median spectrum; second, flag candidates against a local background or local MAD, restricted to the mid-and-high band; third, accept only candidates whose flagged frequencies form a harmonic series with a common spacing consistent with a plausible stride product. A single isolated flagged bin must not be reported as a codec artifact.

Two further guards are required. First, the silence and near-silence case gives MAD equal to 0, which makes the threshold equal to the median. The implementation must add a small epsilon to MAD and must skip detection when the signal RMS is below a silence floor. Second, alpha must be calibrated on labelled real and synthetic material, not fixed from theory. The executable check shows that alpha equal to 3, 5, and 8 all flag the codec tones, but the false-positive count falls as alpha rises. The recommended default is alpha equal to 5 on log magnitude with a local window, with alpha reported in ProcessingStats for every run.

#### Implementation Mapping

The detector maps directly onto the axioms. The STFT and median-MAD computation belong in the DSP package, accept an AudioBuffer, and return a DetectionResult. The comb and notch mitigation belongs in a separate remover engine, accepts an AudioBuffer plus a list of flagged frequencies, and returns a RemovalResult. The orchestrator records the detected fundamental, the flagged bins, alpha, the band limits, and the filter applied. No file I/O, no metadata parsing, and no global state may appear in either engine.

## Implementation Conditions

The verification supports adoption under eight conditions. First, the project must pin a Python baseline of 3.10 or later if `slots=True` is required, or must remove `slots` from the DTO definition. Second, the codebase must separate packages as `spectrath.dsp`, `spectrath.io`, `spectrath.metadata`, and `spectrath.orchestration`, with import rules enforced by a linter. Third, Protocols must be the public contracts, ABCs must be the owned base classes, and runtime Protocol checks must not be treated as validation. Fourth, DTOs must be frozen, must validate in `__post_init__`, and must never carry file handles, parser state, or mutable global references. Fifth, optional dependencies must be declared as extras, imported lazily, and probed with a helper that records availability. Sixth, the codec detector must use the corrected three-stage test: temporal median spectrum, band-restricted local-background MAD flagging with alpha equal to 5 on log magnitude as the default, and harmonic-spacing acceptance, with MAD guarded by an epsilon and a silence floor. Seventh, comb and notch mitigation must estimate the fundamental per file, bound notch depth and width, apply only to flagged bands, and record the filter in ProcessingStats. Eighth, phase mitigation must use a time-varying all-pass bank or seeded per-frame phase dither with an explicit unit in radians per frame and a group-delay ceiling, applied as a single path with preserved inter-channel phase, not as a wet-dry mix with independent per-channel seeds. Each condition is a build-time or test-time gate, not a matter of developer discipline alone.

## Conclusion

The four axioms are usable. Separation of Concerns, Contract-Based Interfaces, and Data Coupling with Functional Cohesion are all supported by standard Python mechanisms that were verified by documentation and by execution. Resilient Degradation is usable for WAV and for classical DSP, and usable as an explicit error or reduced-capability path for FLAC, MP3, metadata scrubbing, and torch inference. The only non-negotiable correction is the Python version for `slots`, and the only non-negotiable design rule is that degradation must never silently produce a partial result, particularly for metadata scrubbing.

The codec, phase, and detector claims are likewise usable with the corrections in the preceding section. Upsampling peaks are architectural and therefore detectable by spacing, not by learned weights. Phase coherence is a valid signal for noise-like content, provided that tonal partials are not treated as evidence on their own. The median-MAD detector is valid as a three-stage test, not as a single global threshold. The three corrections that must not be omitted are the local-background plus harmonic-spacing stage, the explicit unit for phase jitter, and the time-varying character of the phase mitigation.

## Sources

[1] Python Typing Specification, [Protocols](https://typing.python.org/en/latest/spec/protocol.html)
[2] Python Documentation, [abc, Abstract Base Classes](https://docs.python.org/3.14/library/abc.html)
[3] Python Documentation, [dataclasses, Data Classes](https://docs.python.org/3/library/dataclasses.html)
[4] pandas Documentation, [Contributing to the code base](https://pandas.pydata.org/pandas-docs/version/1.5.3/development/contributing_codebase.html)
[5] Python Enhancement Proposals, [PEP 621: Storing project metadata in pyproject.toml](https://www.python.org/dev/peps/pep-621/)
[6] Python Documentation, [wave, Read and write WAV files](https://docs.python.org/3.14/library/wave.html)
[7] librosa Documentation, [librosa.load](https://librosa.org/doc/0.11.0/generated/librosa.load.html)
[8] PyPI, [soundfile](https://pypi.org/project/soundfile/0.10.1/)
[9] PyPI, [mutagen](https://pypi.org/project/mutagen/1.25/)
[10] Software Patterns Lexicon, [Hexagonal Architecture in Python: Ports and Adapters](https://softwarepatternslexicon.com/python/architectural-patterns/hexagonal-architecture-ports-and-adapters/)
[11] Python Type Hints, [Protocol vs ABC for Interfaces](https://www.python-type-hints.com/advanced-typing-patterns-generics/protocol-and-structural-subtyping/protocol-vs-abc-for-interfaces/)
[12] SciPy Documentation, [scipy.signal.resample_poly](https://docs.scipy.org/doc/scipy-1.11.1/reference/generated/scipy.signal.resample_poly.html)
[13] Pons, J., et al., [Upsampling Artifacts in Neural Audio Synthesis](https://ar5iv.labs.arxiv.org/html/2010.14356)
[14] Afchar, D., et al., [A Fourier Explanation of AI-Music Artifacts](https://arxiv.org/html/2506.19108v1)
[15] Liu, Y. C., and Liu, J., [Tracing Decoder Artifacts for Compact Synthetic Speech Screening](https://arxiv.org/html/2609.32050)
[16] Digital Audio Corporation, [Comb Filter: Harmonic Notch Filtering](https://www.manualslib.com/manual/631756/Digital-Audio-Corporation-Pcap-Ii.html?page=79)
[17] Smith, J. O., [Sines Plus Noise Synthesis](http://ccrma.stanford.edu/~jos/sasp/S_N_Synthesis.html)
[18] CodeSOTA, [Voice Fingerprints: Mel Spectrograms, DSP and Griffin-Lim](https://www.codesota.com/speech/voice-fingerprints)
[19] Universal Audio, [Allpass Filters](https://www.uaudio.com/blogs/ua/allpass-filters)
[20] Smith, J. O., [Choice of Hop Size](https://ccrma.stanford.edu/~jos/sasp/Choice_Hop_Size.html)
[21] Temporal Book, [Robust Outlier Detection Methods: MAD and Modified Z-Score](https://temporalbook.icsgen-ai.org/part-2-classical-forecasting/module-08-anomaly-changepoint/section-8.2.html)
