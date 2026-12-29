#define _GNU_SOURCE
#include <dlfcn.h>
#include <link.h>
#include <errno.h>
#include <fcntl.h>
#include <pthread.h>
#include <stdint.h>
#include <limits.h>
#include <ctype.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <unistd.h>
#include <time.h>

#define CONTROL_PATH "/run/owner-carlife-wireless/bridge.sock"
#define MAX_PACKET (8U * 1024U * 1024U)
#define MAX_AUDIO_PACKET (256U * 1024U)

static pthread_mutex_t listener_lock = PTHREAD_MUTEX_INITIALIZER;
static void *factory_listener;
static void *factory_handler;
static void *factory_car_object;
static int wireless_requested;
static bool factory_session_active, factory_starting;
static int native_ready;
static pthread_once_t server_once = PTHREAD_ONCE_INIT;
static uint64_t video_packets;
static int wireless_active;
static uint64_t video_accepted;
static uint64_t video_dropped;
static uint64_t music_forwarded, audio_packets, audio_forwarded, audio_dropped, audio_rejected_controls;
static bool music_initialized, music_announced, music_route_owned, music_paused;
static unsigned music_last_control;
static const char *music_last_drop = "none";
static unsigned video_width, video_height;
static pthread_mutex_t touch_lock = PTHREAD_MUTEX_INITIALIZER;
static struct { int action, x, y; } touch_queue[48];
static unsigned touch_count;
static unsigned key_count;
static int key_queue[64];

/* The protocol dispatcher already converted the factory rotary/button enum.
   Preserve that exact wire key value instead of guessing Android keycodes. */
void forward_factory_key(void *object, const int *event)
    __asm__("_ZN15CarLifeProtocol29CarLifeProtocolDispatcherImpl16SendHardKeyEventERKNS_12HardKeyEventE");
void forward_factory_key(void *object, const int *event)
{
    if (__atomic_load_n(&wireless_requested, __ATOMIC_ACQUIRE)) {
        if (!event || *event < 1 || *event > 255) return;
        pthread_mutex_lock(&touch_lock);
        if (key_count < 64) key_queue[key_count++] = *event;
        pthread_mutex_unlock(&touch_lock);
        return;
    }
    typedef void (*key_fn)(void *, const int *);
    key_fn original = (key_fn)dlsym(RTLD_NEXT,
        "_ZN15CarLifeProtocol29CarLifeProtocolDispatcherImpl16SendHardKeyEventERKNS_12HardKeyEventE");
    if (original) original(object, event);
}

int forward_factory_touch(void *object, const int *event)
    __asm__("_ZN7carlife7CarLife14sendTouchEventERKNS_10TouchEventE");
int forward_factory_touch(void *object, const int *event)
{
    if (__atomic_load_n(&wireless_requested, __ATOMIC_ACQUIRE) && object == factory_car_object) {
        /* Native enum: 1 down, 2 up, 3 move. Android: 0 down, 2 move, 1 up. */
        static const int actions[] = {0, 0, 1, 2};
        if (event[0] < 1 || event[0] > 3 || event[1] < 0 || event[2] < 0 ||
            event[1] > 8191 || event[2] > 8191) return 0;
        pthread_mutex_lock(&touch_lock);
        if (touch_count == 48) touch_count = 0;
        unsigned slot = touch_count++;
        if (event[0] == 3 && slot && touch_queue[slot - 1].action == 2) {
            slot--; touch_count--;
        }
        touch_queue[slot].action = actions[event[0]];
        touch_queue[slot].x = event[1];
        touch_queue[slot].y = event[2];
        pthread_mutex_unlock(&touch_lock);
        return 0;
    }
    typedef int (*touch_fn)(void *, const int *);
    touch_fn original = (touch_fn)dlsym(RTLD_NEXT,
        "_ZN7carlife7CarLife14sendTouchEventERKNS_10TouchEventE");
    return original ? original(object, event) : -1;
}

static void drain_touch(int fd)
{
    char response[1536];
    int at = snprintf(response, sizeof(response), "{\"touch\":[");
    pthread_mutex_lock(&touch_lock);
    for (unsigned i = 0; i < touch_count; i++) {
        at += snprintf(response + at, sizeof(response) - (size_t)at, "%s[%d,%d,%d]",
            i ? "," : "", touch_queue[i].action, touch_queue[i].x, touch_queue[i].y);
    }
    touch_count = 0;
    at += snprintf(response + at, sizeof(response) - (size_t)at, "],\"keys\":[");
    for (unsigned i = 0; i < key_count; i++)
        at += snprintf(response + at, sizeof(response) - (size_t)at, "%s%d", i ? "," : "", key_queue[i]);
    key_count = 0;
    pthread_mutex_unlock(&touch_lock);
    memcpy(response + at, "]}\n", 3);
    send(fd, response, (size_t)at + 3, MSG_NOSIGNAL);
}
struct pending_video { struct pending_video *next; unsigned size, timestamp; unsigned char data[]; };
static struct pending_video *pending_head, *pending_tail;
static unsigned pending_bytes;

static void clear_pending(void)
{
    while (pending_head) {
        struct pending_video *next = pending_head->next;
        free(pending_head); pending_head = next;
    }
    pending_tail = NULL; pending_bytes = 0;
}

typedef void (*constructor_fn)(void *, void *);
typedef void (*session_fn)(void *, const int *, const int *);
typedef void (*screen_fn)(void *);
typedef void (*hide_fn)(void *, int);
typedef void *(*video_instance_fn)(void);
typedef int (*video_size_fn)(void *, int, int);
typedef int (*video_action_fn)(void *);
typedef int (*video_data_fn)(void *, const void *, unsigned, unsigned);
typedef int (*video_init_fn)(void *, void *);

static void *factory_video_delegate;
static void *initialized_projection;
static _Thread_local bool rearming_video_player;

int initialize_factory_projection(void *object) __asm__("_ZN16CinemoProjection4InitEv");
int initialize_factory_projection(void *object)
{
    if (rearming_video_player)
        return object == __atomic_load_n(&initialized_projection, __ATOMIC_ACQUIRE) ? 0 : -1;
    video_action_fn original = (video_action_fn)dlsym(RTLD_NEXT, "_ZN16CinemoProjection4InitEv");
    int result = original ? original(object) : -1;
    if (result == 0) __atomic_store_n(&initialized_projection, object, __ATOMIC_RELEASE);
    return result;
}

int initialize_factory_video(void *object, void *delegate)
    __asm__("_ZN15VideoPlayerStub4InitEP16CLSVideoDelegate");
int initialize_factory_video(void *object, void *delegate)
{
    video_init_fn original = (video_init_fn)dlsym(RTLD_NEXT, "_ZN15VideoPlayerStub4InitEP16CLSVideoDelegate");
    int result = original ? original(object, delegate) : -1;
    if (result == 0 && delegate) __atomic_store_n(&factory_video_delegate, delegate, __ATOMIC_RELEASE);
    return result;
}

static int rearm_factory_video(void *video)
{
    void *delegate = __atomic_load_n(&factory_video_delegate, __ATOMIC_ACQUIRE);
    if (!video || !delegate || !__atomic_load_n(&initialized_projection, __ATOMIC_ACQUIRE)) return -1;

    /* The factory stub queues player creation on its media worker. Projection
       initialization also creates an event thread, which already exists here. */
    rearming_video_player = true;
    int result = initialize_factory_video(video, delegate);
    rearming_video_player = false;
    return result;
}

static void trace(const char *text)
{
    int file = open("/run/owner-carlife-wireless/trace.log", O_WRONLY | O_CREAT | O_APPEND | O_CLOEXEC, 0600);
    if (file >= 0) { write(file, text, strlen(text)); write(file, "\n", 1); close(file); }
}

static int read_exact(int fd, void *output, size_t size)
{
    unsigned char *cursor = output;
    while (size) {
        ssize_t received = read(fd, cursor, size);
        if (received < 0 && errno == EINTR) continue;
        if (received <= 0) return -1;
        cursor += received;
        size -= (size_t)received;
    }
    return 0;
}

static uint64_t route_clock_ms(void)
{
    struct timespec ts;
    if (clock_gettime(CLOCK_MONOTONIC, &ts)) return 0;
    return (uint64_t)ts.tv_sec * 1000 + ts.tv_nsec / 1000000;
}

static uint32_t load_u32(const unsigned char *bytes)
{
    return ((uint32_t)bytes[0] << 24) | ((uint32_t)bytes[1] << 16) |
           ((uint32_t)bytes[2] << 8) | bytes[3];
}

typedef void (*audio_action_fn)(void *);
typedef void (*audio_init_fn)(void *, unsigned, unsigned, unsigned);
typedef void (*audio_packet_fn)(void *, unsigned, const void *, unsigned);
typedef void (*audio_status_fn)(void *, int);
typedef void *(*audio_manager_fn)(void *);
typedef int (*audio_state_fn)(void *, int);

enum { OEM_MUSIC_SOURCE = 1, OEM_NAVIGATION_SOURCE = 2, OEM_VOICE_SOURCE = 3 };
enum { OEM_AUDIO_DISCONNECTED = 1, OEM_AUDIO_CONNECTED = 4 };

struct music_format { unsigned rate, channels, bits; };
static struct music_format pending_music_format, last_music_format;
static bool resume_music_requested;
#define BRIDGE_MUSIC_RESUME_REQUEST 0x3fffeU
/* Local HMI confirmation, never forwarded from a phone control packet. */
#define BRIDGE_MUSIC_SELECTED 0x3fffdU
static uint64_t music_selected_until;
static bool pending_music_active, music_focus_requested;

struct prompt_audio {
    int source;
    video_instance_fn get_channel;
    audio_init_fn init;
    audio_packet_fn packet;
    audio_action_fn end, interrupt;
    bool initialized, owned;
};
static struct prompt_audio navigation_audio = {.source = OEM_NAVIGATION_SOURCE};
static struct prompt_audio voice_audio = {.source = OEM_VOICE_SOURCE};

static struct {
    video_instance_fn get_command, get_music, get_service;
    audio_manager_fn get_manager;
    audio_status_fn music_status, disconnect, connect;
    audio_state_fn get_state;
    audio_init_fn music_init;
    audio_packet_fn music_packet;
    audio_action_fn music_pause, music_resume;
} audio;
static pthread_once_t audio_symbols_once = PTHREAD_ONCE_INIT;
static bool audio_supported;

static void load_audio_symbols(void)
{
    audio.get_command = (video_instance_fn)dlsym(RTLD_DEFAULT, "_ZN18CommandChannelStub11getInstanceEv");
    audio.get_music = (video_instance_fn)dlsym(RTLD_DEFAULT, "_ZN16MediaChannelStub11getInstanceEv");
    audio.get_service = (video_instance_fn)dlsym(RTLD_DEFAULT, "_ZN7carlife4main8CService11getInstanceEv");
    audio.get_manager = (audio_manager_fn)dlsym(RTLD_DEFAULT, "_ZN7carlife4main8CService15getAudioManagerEv");
    audio.music_status = (audio_status_fn)dlsym(RTLD_DEFAULT,
        "_ZN18CommandChannelStub20OnMediaStatusChangedEN15CarLifeProtocol11MediaStatusE");
    audio.disconnect = (audio_status_fn)dlsym(RTLD_DEFAULT,
        "_ZN7carlife7control5audio7Manager10disconnectE14CLIPCAudioType");
    /* Optional on older hosts. Keep initial focus recovery when absent. */
    audio.connect = (audio_status_fn)dlsym(RTLD_DEFAULT,
        "_ZN7carlife7control5audio7Manager7connectE14CLIPCAudioType");
    audio.get_state = (audio_state_fn)dlsym(RTLD_DEFAULT,
        "_ZN7carlife7control5audio7Manager8getStateE14CLIPCAudioType");
    audio.music_init = (audio_init_fn)dlsym(RTLD_DEFAULT, "_ZN16MediaChannelStub6OnInitEjjj");
    audio.music_packet = (audio_packet_fn)dlsym(RTLD_DEFAULT, "_ZN16MediaChannelStub8OnPacketEjPKvj");
    audio.music_pause = (audio_action_fn)dlsym(RTLD_DEFAULT, "_ZN16MediaChannelStub7OnPauseEv");
    audio.music_resume = (audio_action_fn)dlsym(RTLD_DEFAULT, "_ZN16MediaChannelStub8OnResumeEv");

    navigation_audio.get_channel = (video_instance_fn)dlsym(RTLD_DEFAULT, "_ZN14TTSChannelStub11getInstanceEv");
    navigation_audio.init = (audio_init_fn)dlsym(RTLD_DEFAULT, "_ZN14TTSChannelStub6OnInitEjjj");
    navigation_audio.packet = (audio_packet_fn)dlsym(RTLD_DEFAULT, "_ZN14TTSChannelStub8OnPacketEjPKvj");
    navigation_audio.end = (audio_action_fn)dlsym(RTLD_DEFAULT, "_ZN14TTSChannelStub5OnEndEv");

    voice_audio.get_channel = (video_instance_fn)dlsym(RTLD_DEFAULT, "_ZN13VRChannelStub11getInstanceEv");
    voice_audio.init = (audio_init_fn)dlsym(RTLD_DEFAULT, "_ZN13VRChannelStub9OnTTSInitEjjj");
    voice_audio.packet = (audio_packet_fn)dlsym(RTLD_DEFAULT, "_ZN13VRChannelStub11OnTTSPacketEjPKvj");
    voice_audio.end = (audio_action_fn)dlsym(RTLD_DEFAULT, "_ZN13VRChannelStub8OnTTSEndEv");
    voice_audio.interrupt = (audio_action_fn)dlsym(RTLD_DEFAULT, "_ZN13VRChannelStub14OnTTSInterruptEv");

    audio_supported = audio.get_command && audio.get_music && audio.get_service &&
        audio.get_manager && audio.music_status && audio.disconnect && audio.get_state &&
        audio.music_init && audio.music_packet && audio.music_pause && audio.music_resume &&
        navigation_audio.get_channel && navigation_audio.init && navigation_audio.packet && navigation_audio.end &&
        voice_audio.get_channel && voice_audio.init && voice_audio.packet && voice_audio.end && voice_audio.interrupt;
}

static void *factory_audio_manager(void)
{
    void *service = audio.get_service();
    return service ? audio.get_manager(service) : NULL;
}

static int audio_route_state(int source)
{
    void *manager = factory_audio_manager();
    return manager ? audio.get_state(manager, source) : -1;
}

struct music_route_snapshot { bool service, manager; int state; };

static struct music_route_snapshot music_route_snapshot(void)
{
    /* A raw OEM state of 4 can predate our first Init. Keep it separate from
       the route owned by the current worker. Never query a partial binding. */
    void *service = audio_supported && wireless_active && native_ready ? audio.get_service() : NULL;
    void *manager = service ? audio.get_manager(service) : NULL;
    return (struct music_route_snapshot){ service != NULL, manager != NULL,
        manager ? audio.get_state(manager, OEM_MUSIC_SOURCE) : -1 };
}

static bool can_adopt_music(void)
{
    return wireless_active && wireless_requested && native_ready &&
        !factory_session_active && !factory_starting && music_focus_requested &&
        !music_paused && !music_route_owned && pending_music_active && last_music_format.rate;
}

static bool music_source_available(void)
{
    if (music_route_owned) return true;
    const int state = audio_route_state(OEM_MUSIC_SOURCE);
    if (state == OEM_AUDIO_DISCONNECTED) return true;
    return state == OEM_AUDIO_CONNECTED && music_selected_until &&
        route_clock_ms() < music_selected_until && can_adopt_music();
}

static bool apply_music_format(struct music_format format)
{
    void *channel = audio.get_music();
    if (!channel) return false;
    audio.music_init(channel, format.rate, format.channels, format.bits);
    music_initialized = true;
    pending_music_format.rate = 0;
    return true;
}

/* KayipCheung, PR #3: keep the OEM route across a short track change.
   Only an owned route gets a grace period. Stop and focus are independent. */
#define MUSIC_STOP_GRACE_MS 2500
#define MUSIC_FOCUS_GRACE_MS 6000
static uint64_t music_stop_due, music_focus_due, next_music_connect;
static uint64_t music_restart_until;
static uint64_t music_retry_at;
static unsigned music_retries;

/* Both first play and track changes must leave an OEM handoff in progress alone. */
static bool connect_owned_music(uint64_t now)
{
    if (!audio.connect || !music_route_owned || !music_announced || !music_initialized ||
        !music_focus_requested || music_paused || now < next_music_connect) return false;
    void *manager = factory_audio_manager();
    if (!manager || audio.get_state(manager, OEM_MUSIC_SOURCE) != OEM_AUDIO_DISCONNECTED) return false;
    next_music_connect = now + 5000;
    audio.connect(manager, OEM_MUSIC_SOURCE);
    return true;
}

/* Only repair a missed initial focus request. Once PCM has been delivered,
   a later source switch belongs to the driver. Never send an inactive edge. */
static void retry_initial_focus(void)
{
    if (!music_retry_at || !music_focus_requested || music_retries >= 2) return;
    uint64_t now = route_clock_ms();
    if (now < music_retry_at) return;
    /* A second identical focus notification can be ignored by the OEM manager.
       Use the last retry for the disconnected route, never after the first frame. */
    if (music_retries == 1 && audio.connect) {
        if (connect_owned_music(now)) {
            ++music_retries;
            music_retry_at = 0;
        }
        return;
    }
    void *command = audio.get_command();
    if (!command) return;
    ++music_retries;
    music_retry_at = now + 3000;
    audio.music_status(command, 1);
}

static bool set_music_active(bool active)
{
    /* Focus changes do not end the current PCM stream. */
    if (!active) pending_music_active = false;
    if (active == music_announced) return true;
    if (active && !music_source_available()) {
        pending_music_active = true;
        return true;
    }
    void *channel = audio.get_command();
    if (!channel) return false;
    if (active) {
        music_route_owned = true;
        music_selected_until = 0;
    }
    audio.music_status(channel, active);
    music_announced = active;
    music_retries = 0;
    music_retry_at = active ? route_clock_ms() + 1500 : 0;
    pending_music_active = false;
    return true;
}

static void stop_wireless_music(void)
{
    music_selected_until = 0;
    music_stop_due = music_focus_due = 0;
    music_restart_until = 0;
    resume_music_requested = false;
    music_retry_at = 0;
    music_retries = 0;
    pending_music_format.rate = 0;
    pending_music_active = false;
    if (music_initialized) audio.music_pause(audio.get_music());
    if (music_announced) audio.music_status(audio.get_command(), 0);
    if (music_route_owned) {
        void *manager = factory_audio_manager();
        if (manager) audio.disconnect(manager, OEM_MUSIC_SOURCE);
    }
    music_initialized = music_announced = music_route_owned = music_paused = false;
}

static void expire_music_deadlines(void)
{
    if (!music_stop_due && !music_focus_due) return;
    uint64_t now = route_clock_ms();
    if ((music_stop_due && now >= music_stop_due) ||
        (music_focus_due && now >= music_focus_due)) {
        stop_wireless_music();
        /* A real focus loss may be followed by Active + PCM without Init. */
        if (!music_focus_requested && last_music_format.rate)
            pending_music_format = last_music_format;
    }
}

static void defer_music_stop(void)
{
    if (!music_route_owned || !music_announced) {
        stop_wireless_music();
        return;
    }
    if (music_initialized && !music_paused) audio.music_pause(audio.get_music());
    music_initialized = music_paused = resume_music_requested = false;
    pending_music_active = false;
    pending_music_format.rate = 0;
    music_retry_at = 0;
    if (!music_stop_due) music_stop_due = route_clock_ms() + MUSIC_STOP_GRACE_MS;
}

/* Permit one repair for a confirmed restart, never for a source dropped
   during steady playback (the driver may have selected another source). */
static void restore_music_route(void)
{
    if (!music_restart_until || !music_route_owned || !music_focus_requested ||
        music_paused || !music_initialized || !music_announced) return;
    uint64_t now = route_clock_ms();
    if (now >= music_restart_until) {
        music_restart_until = 0;
        return;
    }
    if (audio.connect) {
        if (!connect_owned_music(now)) return;
    } else {
        if (now < next_music_connect || audio_route_state(OEM_MUSIC_SOURCE) != OEM_AUDIO_DISCONNECTED) return;
        void *command = audio.get_command();
        if (!command) return;
        next_music_connect = now + 5000;
        audio.music_status(command, 1);
    }
    music_restart_until = 0;
    music_retry_at = 0;
}

static void finish_prompt(struct prompt_audio *prompt, bool interrupt)
{
    if (!prompt->initialized) return;
    audio_action_fn finish = interrupt ? prompt->interrupt : prompt->end;
    finish(prompt->get_channel());
    prompt->initialized = false;
}

static void stop_wireless_audio(void)
{
    music_focus_requested = false;
    next_music_connect = 0;
    last_music_format.rate = 0;
    resume_music_requested = false;
    stop_wireless_music();
    finish_prompt(&navigation_audio, false);
    finish_prompt(&voice_audio, true);
    navigation_audio.owned = voice_audio.owned = false;
}

static bool initialize_audio(unsigned service, const unsigned char *body, unsigned size)
{
    if (size != 12) return false;
    unsigned rate = load_u32(body);
    unsigned channels = load_u32(body + 4);
    unsigned bits = load_u32(body + 8);
    if (rate < 8000 || rate > 192000 || (channels != 1 && channels != 2) || bits != 16) return false;
    if (service == 0x30001) {
        struct music_format format = {rate, channels, bits};
        last_music_format = format;
        if (music_source_available()) {
            if (!apply_music_format(format)) return false;
        } else {
            pending_music_format = format;
        }
        /* A new Init starts a stream even if its native format must wait. */
        music_paused = false;
        // Some CarLife+ clients send Init, Stop, Init while retaining music focus.
        if (music_focus_requested && !music_announced) return set_music_active(true);
    } else {
        struct prompt_audio *prompt = service == 0x40001 ? &navigation_audio : &voice_audio;
        if (!prompt->owned && audio_route_state(prompt->source) != OEM_AUDIO_DISCONNECTED) return false;
        void *channel = prompt->get_channel();
        if (!channel) return false;
        prompt->init(channel, rate, channels, bits);
        prompt->initialized = prompt->owned = true;
    }
    return true;
}

static bool is_audio_sample(unsigned service)
{
    return service == 0x30006 || service == 0x40003 || service == 0x50003;
}

static bool submit_audio(const unsigned char *payload, unsigned size, unsigned timestamp)
{
    if (size < 4) return false;
    unsigned service = load_u32(payload);
    if (is_audio_sample(service)) audio_packets++;
    if (!wireless_active || !wireless_requested || !native_ready || !audio_supported ||
        factory_session_active || factory_starting) return false;
    const unsigned char *body = payload + 4;
    size -= 4;
    expire_music_deadlines();
    if (service == BRIDGE_MUSIC_SELECTED) {
        if (size) return false;
        /* Only the next live PCM can claim the already selected CarLife
           source. Do not issue a second connect or change the front source. */
        if (can_adopt_music() && audio_route_state(OEM_MUSIC_SOURCE) == OEM_AUDIO_CONNECTED) {
            music_selected_until = route_clock_ms() + 1500;
            /* Some clients send Init -> Stop -> Active -> PCM with no new Init. */
            if (!music_initialized && !pending_music_format.rate) pending_music_format = last_music_format;
        }
        return true;
    }
    if (service == 0x30001 || service == 0x30002 || service == 0x30003) music_selected_until = 0;
    /* The worker has already selected module 3 from the status list. The
       factory command stub owns the AudioManager focus request for music. */
    if (service == BRIDGE_MUSIC_RESUME_REQUEST || service == 0x10026 ||
        (service >= 0x30001 && service <= 0x30004)) music_last_control = service;
    if (service == BRIDGE_MUSIC_RESUME_REQUEST) {
        if (size != 0) return false;
        resume_music_requested = true;
        return true;
    }
    if (service == 0x10026) {
        if (size != 4) return false;
        unsigned status = load_u32(body);
        if (status > 1) return false;
        music_focus_requested = status != 0;
        if (!status) music_selected_until = 0;
        if (!status && music_route_owned && music_announced) {
            if (!music_focus_due) music_focus_due = route_clock_ms() + MUSIC_FOCUS_GRACE_MS;
            return true;
        }
        if (status && music_focus_due) {
            music_focus_due = 0;
            music_restart_until = route_clock_ms() + MUSIC_FOCUS_GRACE_MS;
        }
        return set_music_active(status != 0);
    }
    if (service == 0x30001 || service == 0x40001 || service == 0x50002) return initialize_audio(service, body, size);
    if (is_audio_sample(service)) {
        if (!size || size > MAX_AUDIO_PACKET || size % 2) return false;
        if (service == 0x30006) {
            if (music_focus_due) {
                music_last_drop = "inactive";
                return false;
            }
            // A local unmute or the phone's Resume can be followed by PCM without Init.
            // Defer reopening until the phone has granted music focus and sends PCM.
            if (resume_music_requested && music_focus_requested && last_music_format.rate) {
                if (music_paused && music_initialized) {
                    audio.music_resume(audio.get_music());
                    music_paused = false;
                }
                if (!music_initialized && !pending_music_format.rate) pending_music_format = last_music_format;
                if (!music_announced) pending_music_active = true;
            }
            if (music_paused) {
                music_last_drop = "paused";
                return false;
            }
            /* Restore only an explicitly active stream when the prior source releases its route. */
            if ((pending_music_active || (music_announced && pending_music_format.rate)) && music_source_available()) {
                if (pending_music_format.rate && !apply_music_format(pending_music_format)) return false;
                if (pending_music_active && music_initialized && !set_music_active(true)) return false;
            }
            /* Neither prompts nor a stray Init proves playback resumed. Require
               music PCM following a valid Init/Resume with the source still ours. */
            if (music_stop_due && music_initialized && music_focus_requested &&
                music_announced && music_route_owned) {
                music_stop_due = 0;
                music_restart_until = route_clock_ms() + MUSIC_FOCUS_GRACE_MS;
            }
            int route = music_initialized && music_announced && music_route_owned
                ? audio_route_state(OEM_MUSIC_SOURCE) : -1;
            if (route != OEM_AUDIO_CONNECTED) {
                if (route == OEM_AUDIO_DISCONNECTED) {
                    if (music_restart_until) restore_music_route();
                    else retry_initial_focus();
                }
                music_last_drop = !music_initialized ? "unconfigured" :
                    !music_announced ? "inactive" : !music_route_owned ? "unowned" : "route";
                return false;
            }
            void *channel = audio.get_music();
            if (!channel) {
                music_last_drop = "channel";
                return false;
            }
            audio.music_packet(channel, timestamp, body, size);
            music_forwarded++;
            music_restart_until = 0;
            music_retry_at = 0;
            music_last_drop = "none";
            resume_music_requested = false;
        } else {
            struct prompt_audio *prompt = service == 0x40003 ? &navigation_audio : &voice_audio;
            if (!prompt->initialized) return false;
            void *channel = prompt->get_channel();
            if (!channel) return false;
            prompt->packet(channel, timestamp, body, size);
        }
        audio_forwarded++;
        return true;
    }
    if (size != 0) return false;
    switch (service) {
    case 0x30002:
        defer_music_stop();
        return true;
    case 0x30003:
        resume_music_requested = false;
        /* fall through */
    case 0x30004:
        if (service == 0x30004 && last_music_format.rate) resume_music_requested = true;
        if (!music_initialized && !pending_music_format.rate && !pending_music_active)
            return resume_music_requested;
        music_paused = service == 0x30003;
        if (!music_initialized) return true;
        if (music_paused) audio.music_pause(audio.get_music());
        else audio.music_resume(audio.get_music());
        return true;
    case 0x40002:
        finish_prompt(&navigation_audio, false);
        return true;
    case 0x50004:
    case 0x50006:
        finish_prompt(&voice_audio, service == 0x50006);
        return true;
    default:
        return false;
    }
}

static void session_status(int value)
{
    session_fn notify = (session_fn)dlsym(RTLD_DEFAULT,
        "_ZThn24_N7carlife15corelib_handler12CorelibProxy22onSessionStatusChangedERKNS_13SessionStatusERKNS_16SessionErrorCodeE");
    const int no_error = 0;
    if (notify && factory_listener) notify(factory_listener, &value, &no_error);
}


/* Qt 5 public QGenericArgument layout, verified against qobjectdefs.h. */
struct generic_argument { const void *data; const char *name; };
typedef bool (*invoke_fn)(void *, const char *, int,
    struct generic_argument, struct generic_argument, struct generic_argument,
    struct generic_argument, struct generic_argument, struct generic_argument,
    struct generic_argument, struct generic_argument, struct generic_argument,
    struct generic_argument, struct generic_argument);

static int invoke_factory_slot(const char *slot, const char *uri)
{
    invoke_fn invoke = (invoke_fn)dlsym(RTLD_DEFAULT,
        "_ZN11QMetaObject12invokeMethodEP7QObjectPKcN2Qt14ConnectionTypeE22QGenericReturnArgument16QGenericArgumentS7_S7_S7_S7_S7_S7_S7_S7_S7_");
    typedef void (*string_fn)(void *, const char *, int);
    typedef void (*destruct_fn)(int, void *);
    string_fn make_string = (string_fn)dlsym(RTLD_DEFAULT, "_ZN7QString15fromUtf8_helperEPKci");
    destruct_fn destruct = (destruct_fn)dlsym(RTLD_DEFAULT, "_ZN9QMetaType8destructEiPv");
    if (!factory_handler || !invoke || !make_string || !destruct) return -7;
    struct generic_argument empty = {NULL, NULL};
    struct generic_argument argument = empty;
    void *string_data = NULL;
    if (uri) {
        make_string(&string_data, uri, (int)strlen(uri));
        argument.data = &string_data;
        argument.name = "QString";
    }
    bool result = invoke(factory_handler, slot, 2, empty, argument,
        empty, empty, empty, empty, empty, empty, empty, empty, empty);
    if (uri) destruct(10, &string_data);
    return result ? 0 : -8;
}

static void clear_wireless_guidance(void);

/* The factory Qt callbacks and the wireless socket can finish in either order.
   Keep ownership under listener_lock. A late socket close must never stop USB. */
static bool queued_wireless_stop;
static uint32_t factory_generation;
static bool video_starting;

/* HMI notifications may synchronously trigger a real USB session. Never hold
   listener_lock across those calls. Recheck the owner after returning. */
static bool owns_wireless_locked(uint32_t generation, bool active)
{
    return generation == factory_generation && !factory_session_active &&
        wireless_requested && !!wireless_active == active;
}

static bool owns_wireless(uint32_t generation, bool active)
{
    pthread_mutex_lock(&listener_lock);
    bool current = owns_wireless_locked(generation, active);
    pthread_mutex_unlock(&listener_lock);
    return current;
}

/* A physical unplug can skip stopSession. Only retire the local marker for
   the exact session observed idle by the HMI. Never call the OEM stop here. */
static void retire_unplugged_factory(uint32_t generation)
{
    if (!generation || generation != factory_generation || !factory_session_active ||
        factory_starting || wireless_active || wireless_requested) return;
    factory_session_active = false;
    trace("retired unplugged factory session");
}

/* Match CommandChannelStub::OnDisconnected. Pause preserves the shared
   player for the next USB session. VideoPlayerStub::Stop releases it.
   Called under listener_lock, before handing the player back to the OEM. */
static void pause_wireless_video(void)
{
    if (!native_ready && !video_starting) return;
    video_starting = false;
    native_ready = 0;
    video_instance_fn video = (video_instance_fn)dlsym(RTLD_DEFAULT, "_Z16GetVideoInstancev");
    video_action_fn pause_video = (video_action_fn)dlsym(RTLD_DEFAULT, "_ZN15VideoPlayerStub5PauseEv");
    typedef int (*remote_fn)(void *, int);
    video_instance_fn command = (video_instance_fn)dlsym(RTLD_DEFAULT,
        "_ZN18CommandChannelStub11getInstanceEv");
    remote_fn remote = (remote_fn)dlsym(RTLD_DEFAULT,
        "_ZN18CommandChannelStub20setRemoteVideoStatusE17RemoteVideoStatus");
    video_instance_fn channel = (video_instance_fn)dlsym(RTLD_DEFAULT,
        "_ZN16VideoChannelStub11getInstanceEv");
    typedef void (*reset_fn)(void *);
    reset_fn reset = (reset_fn)dlsym(RTLD_DEFAULT, "_ZN16VideoChannelStub14InitFirstPFlagEv");
    void *player = video ? video() : NULL;
    if (player && pause_video) pause_video(player);
    else trace("wireless player pause unavailable");
    void *control = command ? command() : NULL;
    if (control && remote) remote(control, 0);
    void *stream = channel ? channel() : NULL;
    if (stream && reset) reset(stream);
}

static void release_wireless_owner(void)
{
    pause_wireless_video();
    wireless_active = 0;
    __atomic_store_n(&wireless_requested, 0, __ATOMIC_RELEASE);
    clear_pending();
    clear_wireless_guidance();
    stop_wireless_audio();
}

static int stop_wireless(void)
{
    if (!wireless_active || !wireless_requested || factory_session_active) return 0;
    clear_wireless_guidance();
    stop_wireless_audio();
    if (factory_handler && wireless_requested) {
        /* Keep native_ready until either the queued stop runs or USB takes
           over. Both paths must pause the player exactly once. */
        wireless_active = 0;
        int result = invoke_factory_slot("onStopSession", NULL);
        queued_wireless_stop = result == 0;
        if (result) release_wireless_owner();
        return result;
    }
    pause_wireless_video();
    hide_fn hide = (hide_fn)dlsym(RTLD_DEFAULT,
        "_ZThn24_N7carlife15corelib_handler12CorelibProxy22onRemoteScreenInactiveENS_25eRemoteScreenInactiveTypeE");
    if (hide && factory_listener) hide(factory_listener, 0);
    session_status(4); /* APP_BACKGROUND */
    session_status(3); /* APP_INACTIVE */
    session_status(1); /* DEVICE_DISCONNECTED */
    release_wireless_owner();
    return 0;
}

static int begin_wireless(unsigned width, unsigned height)
{
    /* A pending stop keeps wireless_requested until it runs. If real USB
       took ownership first, its old callback is only a notification to
       discard. It must not reserve the player after USB has gone idle. */
    if (factory_session_active || wireless_active || wireless_requested) return -4;
    video_instance_fn get_video = (video_instance_fn)dlsym(RTLD_DEFAULT, "_Z16GetVideoInstancev");
    video_size_fn size_video = (video_size_fn)dlsym(RTLD_DEFAULT, "_ZN15VideoPlayerStub18setVideoStreamInfoEii");
    video_action_fn play_video = (video_action_fn)dlsym(RTLD_DEFAULT, "_ZN15VideoPlayerStub4PlayEv");
    screen_fn show = (screen_fn)dlsym(RTLD_DEFAULT,
        "_ZThn24_N7carlife15corelib_handler12CorelibProxy20onRemoteScreenActiveEv");
    session_fn status = (session_fn)dlsym(RTLD_DEFAULT,
        "_ZThn24_N7carlife15corelib_handler12CorelibProxy22onSessionStatusChangedERKNS_13SessionStatusERKNS_16SessionErrorCodeE");
    if (!factory_listener || !get_video || !size_video || !play_video || !show || !status) return -2;
    if (!__atomic_load_n(&factory_video_delegate, __ATOMIC_ACQUIRE) ||
        !__atomic_load_n(&initialized_projection, __ATOMIC_ACQUIRE)) return -10;
    if (width < 640 || width > 4096 || height < 360 || height > 2160) return -3;
    video_packets = video_accepted = video_dropped = 0;
    music_forwarded = audio_packets = audio_forwarded = audio_dropped = audio_rejected_controls = 0;
    music_last_control = 0;
    music_last_drop = "none";
    video_width = width; video_height = height;
    pthread_mutex_lock(&touch_lock);
    touch_count = 0;
    key_count = 0;
    pthread_mutex_unlock(&touch_lock);
    __atomic_store_n(&wireless_requested, 1, __ATOMIC_RELEASE);
    native_ready = 0;
    wireless_active = 1;
    int invoked = invoke_factory_slot("onStartSession",
        "aoap://usb:///dev/bus/usb/000/000");
    if (invoked) { wireless_active = 0; __atomic_store_n(&wireless_requested, 0, __ATOMIC_RELEASE); }
    return invoked;
}

/* Preserve the factory SPS/PPS and keyframe cache before decoder readiness. */
static int push_video(const void *bytes, unsigned size, unsigned timestamp)
{
    video_instance_fn instance = (video_instance_fn)dlsym(RTLD_DEFAULT,
        "_ZN16VideoChannelStub11getInstanceEv");
    typedef void (*packet_fn)(void *, int, unsigned, const void *, unsigned);
    packet_fn packet = (packet_fn)dlsym(RTLD_DEFAULT,
        "_ZN16VideoChannelStub8OnPacketEN15CarLifeProtocol16VideoPackageTypeEjPKvj");
    if (!wireless_active || !instance || !packet) return -2;
    video_packets++;
    if (native_ready) packet(instance(), 0, timestamp, bytes, size);
    else {
        if (size > MAX_PACKET - pending_bytes) return -9;
        struct pending_video *item = malloc(sizeof(*item) + size);
        if (!item) return -9;
        item->next = NULL; item->size = size; item->timestamp = timestamp;
        memcpy(item->data, bytes, size);
        if (pending_tail) pending_tail->next = item; else pending_head = item;
        pending_tail = item; pending_bytes += size;
    }
    return 0;
}

int observe_video(void *object, const void *bytes, unsigned size, unsigned timestamp)
    __asm__("_ZN15VideoPlayerStub8PushDataEPKvjj");
int observe_video(void *object, const void *bytes, unsigned size, unsigned timestamp)
{
    video_data_fn original = (video_data_fn)dlsym(RTLD_NEXT,
        "_ZN15VideoPlayerStub8PushDataEPKvjj");
    int result = original ? original(object, bytes, size, timestamp) : -1;
    if (wireless_requested) {
        if (result == 0) video_accepted++; else video_dropped++;
    }
    return result;
}

static void channel_status(int status)
{
    video_instance_fn instance = (video_instance_fn)dlsym(RTLD_DEFAULT,
        "_ZN18CommandChannelStub11getInstanceEv");
    typedef void (*set_fn)(void *, int);
    set_fn set = (set_fn)dlsym(RTLD_DEFAULT,
        "_ZN18CommandChannelStub23setCurrentSessionStatusE13SessionStatus");
    if (instance && set) set(instance(), status);
}

/* Provisioned by the CarLife installer after OAP assigns the app UID. */
static int is_carlife_app(uid_t uid)
{
    const char path[] = "/run/owner-carlife-wireless/app.uid";
    int fd = open(path, O_RDONLY | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK);
    if (fd < 0) return 0;
    char line[32] = {0};
    struct stat info;
    ssize_t count = -1;
    if (!fstat(fd, &info) && S_ISREG(info.st_mode) &&
        info.st_uid == 0 && !(info.st_mode & 022) && info.st_size > 0 &&
        info.st_size < (off_t)sizeof(line))
        count = read(fd, line, sizeof(line) - 1);
    close(fd);
    if (count <= 0 || !isdigit((unsigned char)line[0])) return 0;
    char *end;
    unsigned long assigned = strtoul(line, &end, 10);
    return assigned > 0 && assigned < UINT_MAX && assigned == uid &&
        (*end == '\0' || (*end == '\n' && end[1] == '\0'));
}

/* P18 23w44.2-1-3 libCarLife.so, x86-64 GNU libstdc++ ABI.
 * These are borrowed views. The OEM callbacks take const references and copy fields
 * before returning. The native buffer and its fields stay live for the entire call. */
struct oem_borrowed_string {
    const unsigned char *data;
    size_t size;
    unsigned char reserved[16];
};

struct oem_media_info {
    struct oem_borrowed_string source, song, artist, album, art;
    uint32_t duration, playlist_size;
    struct oem_borrowed_string song_id;
    uint32_t mode;
};

struct oem_turn_info {
    uint32_t action, next_turn;
    struct oem_borrowed_string road;
    uint32_t total, remain;
    const unsigned char *icon_begin, *icon_end, *icon_capacity;
};

_Static_assert(sizeof(struct oem_borrowed_string) == 32, "P18 string layout");
_Static_assert(__builtin_offsetof(struct oem_media_info, mode) == 0xc8, "P18 media layout");
_Static_assert(__builtin_offsetof(struct oem_turn_info, icon_begin) == 0x30, "P18 navigation layout");

static pthread_once_t projection_info_once = PTHREAD_ONCE_INIT;
static bool projection_info_supported;
static video_instance_fn projection_command_instance;
static void (*on_media_info)(void *, const struct oem_media_info *);
static void (*on_turn_info)(void *, const struct oem_turn_info *);
static void (*on_media_progress)(void *, unsigned);
static void (*on_navigation_status)(void *, unsigned);
static bool wireless_guidance_active;

static int match_carlife_build(struct dl_phdr_info *info, size_t size, void *address)
{
    (void)size;
    static const unsigned char build_id[] = {
        0xc9, 0x50, 0x59, 0xa3, 0xe8, 0x9d, 0x67, 0x28, 0x26, 0x7b,
        0x0c, 0x77, 0xd3, 0x4f, 0x7d, 0xeb, 0x94, 0x0f, 0x2d, 0xd7
    };
    if (info->dlpi_addr != (uintptr_t)address) return 0;
    for (unsigned i = 0; i < info->dlpi_phnum; i++) {
        const ElfW(Phdr) *segment = &info->dlpi_phdr[i];
        if (segment->p_type != PT_NOTE) continue;
        const unsigned char *note = (const void *)(info->dlpi_addr + segment->p_vaddr);
        size_t left = segment->p_filesz;
        while (left >= sizeof(ElfW(Nhdr))) {
            ElfW(Nhdr) header;
            memcpy(&header, note, sizeof(header));
            note += sizeof(header);
            left -= sizeof(header);
            const size_t name_size = ((size_t)header.n_namesz + 3) & ~(size_t)3;
            const size_t desc_size = ((size_t)header.n_descsz + 3) & ~(size_t)3;
            if (name_size > left || desc_size > left - name_size) break;
            if (header.n_type == NT_GNU_BUILD_ID && header.n_namesz == 4 &&
                header.n_descsz == sizeof(build_id) && memcmp(note, "GNU", 4) == 0 &&
                memcmp(note + name_size, build_id, sizeof(build_id)) == 0) return 1;
            note += name_size + desc_size;
            left -= name_size + desc_size;
        }
    }
    return 0;
}

static void load_projection_info_symbols(void)
{
    projection_command_instance = (video_instance_fn)dlsym(RTLD_DEFAULT, "_ZN18CommandChannelStub11getInstanceEv");
    on_media_info = dlsym(RTLD_DEFAULT, "_ZN18CommandChannelStub11OnMediaInfoERKN15CarLifeProtocol9MediaInfoE");
    on_turn_info = dlsym(RTLD_DEFAULT, "_ZN18CommandChannelStub18OnNaviNextTurnInfoERKN15CarLifeProtocol16NaviNextTurnInfoE");
    on_media_progress = dlsym(RTLD_DEFAULT, "_ZN18CommandChannelStub15OnMediaProgressEj");
    on_navigation_status = dlsym(RTLD_DEFAULT, "_ZN18CommandChannelStub19OnNaviStatusChangedEN15CarLifeProtocol10NaviStatusE");
    Dl_info media_library, turn_library, command_library, progress_library, navigation_library;
    projection_info_supported = projection_command_instance && on_media_info && on_turn_info && on_media_progress &&
        dladdr(on_media_progress, &progress_library) &&
        dladdr(on_media_info, &media_library) && dladdr(on_turn_info, &turn_library) &&
        dladdr(projection_command_instance, &command_library) &&
        media_library.dli_fbase == progress_library.dli_fbase &&
        media_library.dli_fbase == turn_library.dli_fbase &&
        media_library.dli_fbase == command_library.dli_fbase &&
        dl_iterate_phdr(match_carlife_build, media_library.dli_fbase) == 1;
    if (!projection_info_supported || !on_navigation_status ||
        !dladdr(on_navigation_status, &navigation_library) ||
        navigation_library.dli_fbase != media_library.dli_fbase) on_navigation_status = NULL;
}

static void set_wireless_guidance(void *stub, unsigned active)
{
    if (!on_navigation_status || !stub || active > 1 ||
        wireless_guidance_active == (active != 0)) return;
    on_navigation_status(stub, active);
    wireless_guidance_active = active != 0;
    trace(active ? "wireless guidance active" : "wireless guidance cleared");
}

static void clear_wireless_guidance(void)
{
    if (!wireless_guidance_active) return;
    set_wireless_guidance(projection_command_instance(), 0);
    wireless_guidance_active = false;
}

static bool projection_string(struct oem_borrowed_string *field,
                              const unsigned char **cursor, const unsigned char *end)
{
    if ((size_t)(end - *cursor) < 4) return false;
    unsigned size = load_u32(*cursor);
    *cursor += 4;
    if (size > 65536 || (size_t)(end - *cursor) <= size || (*cursor)[size]) return false;
    field->data = *cursor;
    field->size = size;
    *cursor += size + 1;
    return true;
}

static void submit_projection_info(const unsigned char *body, unsigned size)
{
    if (!body || size < 8 || size > 70 * 1024 || !native_ready || !wireless_active) return;
    const unsigned service = load_u32(body);
    const unsigned char *cursor = body + 4, *end = body + size;
    pthread_once(&projection_info_once, load_projection_info_symbols);
    if (!projection_info_supported) return;
    void *stub = projection_command_instance();
    if (!stub) return;
    if (service == 0x10026 && size == 8) {
        set_wireless_guidance(stub, load_u32(cursor));
    } else if (service == 0x10036 && size == 8) {
        on_media_progress(stub, load_u32(cursor));
    } else if (service == 0x10035) {
        struct oem_media_info info = {0};
        struct oem_borrowed_string *fields[] = {
            &info.source, &info.song, &info.artist, &info.album, &info.art, &info.song_id,
        };
        for (unsigned i = 0; i < sizeof(fields) / sizeof(fields[0]); i++) {
            if (!projection_string(fields[i], &cursor, end)) return;
        }
        if (end - cursor != 12) return;
        info.duration = load_u32(cursor);
        info.playlist_size = load_u32(cursor + 4);
        info.mode = load_u32(cursor + 8);
        on_media_info(stub, &info);
    } else if (service == 0x10030 && end - cursor >= 16) {
        struct oem_turn_info turn = {0};
        turn.action = load_u32(cursor);
        turn.next_turn = load_u32(cursor + 4);
        turn.total = load_u32(cursor + 8);
        turn.remain = load_u32(cursor + 12);
        cursor += 16;
        if (!projection_string(&turn.road, &cursor, end)) return;
        struct oem_borrowed_string icon = {0};
        if (!projection_string(&icon, &cursor, end) || cursor != end) return;
        turn.icon_begin = icon.data;
        turn.icon_end = turn.icon_capacity = icon.data + icon.size;
        on_turn_info(stub, &turn);
        char detail[120];
        snprintf(detail, sizeof(detail), "wireless turn action=%u turn=%u remain=%u total=%u",
                 turn.action, turn.next_turn, turn.remain, turn.total);
        trace(detail);
    }
}

static void handle_client(int fd)
{
    trace("client accepted");
    struct ucred credentials;
    socklen_t length = sizeof(credentials);
    if (getsockopt(fd, SOL_SOCKET, SO_PEERCRED, &credentials, &length)) return;
    if (credentials.uid != 0 && !is_carlife_app(credentials.uid)) return;
    trace("peer accepted");
    unsigned char header[12];
    int owns_session = 0;
    while (read_exact(fd, header, sizeof(header)) == 0) {
        unsigned size = load_u32(header);
        unsigned command = load_u32(header + 4);
        unsigned timestamp = load_u32(header + 8);
        if (size > MAX_PACKET) break;
        void *payload = size ? malloc(size) : NULL;
        if (size && (!payload || read_exact(fd, payload, size))) { free(payload); break; }
        pthread_mutex_lock(&listener_lock);
        int result = 0;
        if (command == 0 || (command == 7 && !size && !owns_session && credentials.uid == 0)) {
            if (command == 7) retire_unplugged_factory(timestamp);
            pthread_once(&audio_symbols_once, load_audio_symbols);
            if (factory_handler) pthread_once(&projection_info_once, load_projection_info_symbols);
            expire_music_deadlines();
            const struct music_route_snapshot oem = music_route_snapshot();
            char response[1280];
            int count = snprintf(response, sizeof(response),
                "{\"listenerCaptured\":%s,\"handlerCaptured\":%s,\"nativeReady\":%s,\"active\":%s,"
                "\"videoPackets\":%llu,\"accepted\":%llu,\"dropped\":%llu,\"audioBridge\":%d,"
                "\"audioPackets\":%llu,\"audioForwarded\":%llu,\"audioDropped\":%llu,"
                "\"audioRejectedControls\":%llu,\"musicForwarded\":%llu,\"musicRouteState\":%d,"
                "\"oemMusicRouteState\":%d,\"musicRouteOwned\":%s,\"oemAudioService\":%s,\"oemAudioManager\":%s,"
                "\"projectionInfoBridge\":%d,\"musicConfigured\":%s,\"musicFocusRequested\":%s,"
                "\"musicRetries\":%u,\"musicLastControl\":%u,\"musicLastDrop\":\"%s\",\"musicPaused\":%s,\"musicAnnounced\":%s,"
                "\"musicFocusLossPending\":%s,\"musicStopPending\":%s,\"factoryActive\":%s,\"factoryGeneration\":%u}\n",
                factory_listener ? "true" : "false",
                factory_handler ? "true" : "false", native_ready && wireless_active ? "true" : "false", wireless_active ? "true" : "false",
                (unsigned long long)video_packets, (unsigned long long)video_accepted, (unsigned long long)video_dropped,
                audio_supported ? 1 : 0, (unsigned long long)audio_packets, (unsigned long long)audio_forwarded,
                (unsigned long long)audio_dropped, (unsigned long long)audio_rejected_controls, (unsigned long long)music_forwarded,
                music_route_owned ? oem.state : -1,
                oem.state, music_route_owned ? "true" : "false",
                oem.service ? "true" : "false", oem.manager ? "true" : "false",
                projection_info_supported ? 1 : 0,
                music_initialized ? "true" : "false", music_focus_requested ? "true" : "false",
                music_retries, music_last_control, music_last_drop, music_paused ? "true" : "false",
                music_announced ? "true" : "false",
                music_focus_due ? "true" : "false", music_stop_due ? "true" : "false",
                factory_session_active ? "true" : "false", factory_starting ? 0 : factory_generation);
            if (count > 0 && (size_t)count < sizeof(response)) {
                send(fd, response, (size_t)count, MSG_NOSIGNAL);
                trace("status sent");
            }
        } else if (command == 1 && size == 8) {
            result = begin_wireless(load_u32(payload), load_u32((unsigned char *)payload + 4));
            owns_session = result == 0;
        } else if (command == 2 && size) {
            result = owns_session ? push_video(payload, size, timestamp) : -1;
        } else if (command == 5) {
            if (owns_session && !submit_audio(payload, size, timestamp)) {
                if (size >= 4 && is_audio_sample(load_u32(payload))) audio_dropped++;
                else audio_rejected_controls++;
            }
        } else if (command == 6) {
            if (owns_session) submit_projection_info(payload, size);
        } else if (command == 4 && size == 0 && owns_session) {
            drain_touch(fd);
        } else if (command == 3 && owns_session) {
            result = stop_wireless();
            owns_session = 0;
        } else result = -1;
        pthread_mutex_unlock(&listener_lock);
        free(payload);
        if (result < 0) {
            char response[80];
            int count = snprintf(response, sizeof(response), "{\"error\":%d}\n", result);
            send(fd, response, (size_t)count, MSG_NOSIGNAL);
            break;
        }
    }
    if (owns_session) {
        pthread_mutex_lock(&listener_lock);
        stop_wireless();
        pthread_mutex_unlock(&listener_lock);
    }
}

static void *server_loop(void *unused)
{
    (void)unused;
    int fd = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0);
    if (fd < 0) return NULL;
    struct sockaddr_un address = {.sun_family = AF_UNIX};
    memcpy(address.sun_path, CONTROL_PATH, sizeof(CONTROL_PATH));
    /* The launcher creates the private runtime directory. An existing socket
       belongs to another run and is left in place. */
    if (bind(fd, (struct sockaddr *)&address, sizeof(address)) || listen(fd, 2)) {
        close(fd);
        return NULL;
    }
    chmod(CONTROL_PATH, 0666);
    trace("server listening");
    for (;;) {
        trace("waiting for client");
        int client = accept(fd, NULL, NULL);
        trace("accept returned");
        if (client < 0) { if (errno == EINTR) continue; break; }
        handle_client(client);
        close(client);
    }
    close(fd);
    unlink(CONTROL_PATH);
    return NULL;
}

static void start_server(void)
{
    pthread_t thread;
    if (!pthread_create(&thread, NULL, server_loop, NULL)) pthread_detach(thread);
}

static void capture_listener(void *listener)
{
    pthread_mutex_lock(&listener_lock);
    factory_listener = listener;
    pthread_mutex_unlock(&listener_lock);
    trace("listener captured");
    pthread_once(&server_once, start_server);
}

void factory_constructor_one(void *object, void *listener)
    __asm__("_ZN7carlife7CarLifeC1EPNS_15CarLifeListenerE");
void factory_constructor_one(void *object, void *listener)
{
    constructor_fn original = (constructor_fn)dlsym(RTLD_NEXT,
        "_ZN7carlife7CarLifeC1EPNS_15CarLifeListenerE");
    if (!original) _exit(126);
    original(object, listener);
    factory_car_object = object;
    capture_listener(listener);
}

void factory_constructor_two(void *object, void *listener)
    __asm__("_ZN7carlife7CarLifeC2EPNS_15CarLifeListenerE");
void factory_constructor_two(void *object, void *listener)
{
    constructor_fn original = (constructor_fn)dlsym(RTLD_NEXT,
        "_ZN7carlife7CarLifeC2EPNS_15CarLifeListenerE");
    if (!original) _exit(126);
    original(object, listener);
    factory_car_object = object;
    capture_listener(listener);
}

typedef void *(*connect_impl_fn)(void *, const void *, void **,
    const void *, void **, void *, int, const int *, const void *);

void *capture_qt_connection(void *result, const void *sender, void **signal,
    const void *receiver, void **slot, void *slot_object, int connection_type,
    const int *types, const void *sender_meta)
    __asm__("_ZN7QObject11connectImplEPKS_PPvS1_S3_PN9QtPrivate15QSlotObjectBaseEN2Qt14ConnectionTypeEPKiPK11QMetaObject");

void *capture_qt_connection(void *result, const void *sender, void **signal,
    const void *receiver, void **slot, void *slot_object, int connection_type,
    const int *types, const void *sender_meta)
{
    connect_impl_fn original = (connect_impl_fn)dlsym(RTLD_NEXT,
        "_ZN7QObject11connectImplEPKS_PPvS1_S3_PN9QtPrivate15QSlotObjectBaseEN2Qt14ConnectionTypeEPKiPK11QMetaObject");
    if (!original) _exit(126);
    void *returned = original(result, sender, signal, receiver, slot,
        slot_object, connection_type, types, sender_meta);
    if (receiver) {
        typedef const void *(*meta_fn)(const void *);
        const void *expected = dlsym(RTLD_DEFAULT,
            "_ZN7carlife15corelib_handler14CorelibHandler16staticMetaObjectE");
        void **vtable = *(void ***)receiver;
        if (expected && ((meta_fn)vtable[0])(receiver) == expected) {
            factory_handler = (void *)receiver;
            trace("factory handler captured");
        }
    }
    return returned;
}

int wireless_start_session(void *object, int type, const void *id)
    __asm__("_ZN7carlife7CarLife12startSessionENS_10DeviceTypeENSt7__cxx1112basic_stringIcSt11char_traitsIcESaIcEEE");
int wireless_start_session(void *object, int type, const void *id)
{
    const char *data = *(const char * const *)id;
    size_t length = *((const size_t *)id + 1);
    const bool owner = object == factory_car_object;
    const bool synthetic = owner && type == 0 && length == 3 && data && !memcmp(data, "0,0", 3);
    if (synthetic) {
        /* The artificial 000/000 URI is ours. Never forward a cancelled queued
           start to the real USB implementation, even if the socket went away. */
        pthread_mutex_lock(&listener_lock);
        const uint32_t generation = factory_generation;
        bool allowed = owns_wireless_locked(generation, true);
        /* Starts and stops are queued on the same Qt receiver. Once the next
           start is dispatched, an undelivered older stop no longer owns it. */
        if (allowed) queued_wireless_stop = false;
        pthread_mutex_unlock(&listener_lock);
        if (!allowed) return -1;
        video_instance_fn get_video = (video_instance_fn)dlsym(RTLD_DEFAULT, "_Z16GetVideoInstancev");
        video_size_fn size_video = (video_size_fn)dlsym(RTLD_DEFAULT, "_ZN15VideoPlayerStub18setVideoStreamInfoEii");
        video_action_fn play_video = (video_action_fn)dlsym(RTLD_DEFAULT, "_ZN15VideoPlayerStub4PlayEv");
        if (!get_video || !size_video || !play_video) return -1;
        typedef void *(*projection_fn)(void);
        typedef void (*clear_fn)(void *, int);
        projection_fn get_projection = (projection_fn)dlsym(RTLD_DEFAULT, "_ZN16CinemoProjection11getInstanceEv");
        clear_fn clear = (clear_fn)dlsym(RTLD_DEFAULT, "_ZN16CinemoProjection12clearOptionsEi");
        if (!get_projection || !clear) {
            trace("wireless projection methods unavailable");
            return -1;
        }
        void *video = get_video();
        if (rearm_factory_video(video) != 0) {
            trace("wireless player rearm failed");
            return -1;
        }
        if (!owns_wireless(generation, true)) return -1;
        clear(get_projection(), 0x12);
        trace("wireless player creation queued");
        video_instance_fn channel = (video_instance_fn)dlsym(RTLD_DEFAULT,
            "_ZN16VideoChannelStub11getInstanceEv");
        typedef void (*reset_fn)(void *);
        reset_fn reset = (reset_fn)dlsym(RTLD_DEFAULT, "_ZN16VideoChannelStub14InitFirstPFlagEv");
        if (channel && reset) reset(channel());
        channel_status(2);
        if (!owns_wireless(generation, true)) return -1;
        session_status(0);
        if (!owns_wireless(generation, true)) return -1;
        session_status(2);
        if (!owns_wireless(generation, true)) return -1;
        /* The factory worker receives (height, width) and stores the inverse
           order in Cinemo's source dimensions. */
        size_video(video, (int)video_height, (int)video_width);
        pthread_mutex_lock(&listener_lock);
        allowed = owns_wireless_locked(generation, true);
        if (allowed) video_starting = true;
        pthread_mutex_unlock(&listener_lock);
        if (!allowed) return -1;
        play_video(video);
        if (!owns_wireless(generation, true)) return -1;
        session_status(5);
        if (!owns_wireless(generation, true)) return -1;
        screen_fn show = (screen_fn)dlsym(RTLD_DEFAULT,
            "_ZThn24_N7carlife15corelib_handler12CorelibProxy20onRemoteScreenActiveEv");
        if (show) show(factory_listener);
        pthread_mutex_lock(&listener_lock);
        if (!owns_wireless_locked(generation, true)) {
            pthread_mutex_unlock(&listener_lock);
            return -1;
        }
        video_starting = false;
        native_ready = 1;
        typedef void (*packet_fn)(void *, int, unsigned, const void *, unsigned);
        packet_fn deliver = (packet_fn)dlsym(RTLD_DEFAULT,
            "_ZN16VideoChannelStub8OnPacketEN15CarLifeProtocol16VideoPackageTypeEjPKvj");
        if (channel && deliver) {
            for (struct pending_video *item = pending_head; item; item = item->next)
                deliver(channel(), 0, item->timestamp, item->data, item->size);
        }
        clear_pending();
        pthread_mutex_unlock(&listener_lock);
        trace("wireless session prepared");
        return 0;
    }
    typedef int (*original_fn)(void *, int, const void *);
    original_fn original = (original_fn)dlsym(RTLD_NEXT,
        "_ZN7carlife7CarLife12startSessionENS_10DeviceTypeENSt7__cxx1112basic_stringIcSt11char_traitsIcESaIcEEE");
    if (!original) return -1;
    if (!owner) return original(object, type, id);
    pthread_mutex_lock(&listener_lock);
    bool already_active = factory_session_active;
    if (++factory_generation == 0) ++factory_generation;
    const uint32_t generation = factory_generation;
    factory_starting = true;
    factory_session_active = true;
    if (wireless_requested || wireless_active) {
        release_wireless_owner();
        trace("wireless yielded to factory session");
    }
    pthread_mutex_unlock(&listener_lock);
    int result = original(object, type, id);
    pthread_mutex_lock(&listener_lock);
    if (generation == factory_generation) {
        factory_starting = false;
        if (result && !already_active) factory_session_active = false;
    }
    pthread_mutex_unlock(&listener_lock);
    return result;
}

int wireless_stop_session(void *object)
    __asm__("_ZN7carlife7CarLife11stopSessionEv");
int wireless_stop_session(void *object)
{
    const bool owner = object == factory_car_object;
    pthread_mutex_lock(&listener_lock);
    const bool queued = owner && queued_wireless_stop;
    const uint32_t generation = factory_generation;
    if (queued) queued_wireless_stop = false;
    if (queued && wireless_active) {
        /* stop_wireless clears wireless_active before queuing. An active
           request here belongs to a newer start, still waiting in Qt. */
        pthread_mutex_unlock(&listener_lock);
        return 0;
    }
    const bool wireless = owner && wireless_requested && !factory_session_active;
    /* The socket can close while the factory is processing the stop callback.
       Retire its ownership before notifying the HMI, so it cannot queue a second stop. */
    if (wireless) {
        wireless_active = 0;
        pause_wireless_video();
    }
    pthread_mutex_unlock(&listener_lock);
    if (queued && !wireless) return 0;
    if (wireless) {
        hide_fn hide = (hide_fn)dlsym(RTLD_DEFAULT,
            "_ZThn24_N7carlife15corelib_handler12CorelibProxy22onRemoteScreenInactiveENS_25eRemoteScreenInactiveTypeE");
        if (hide) hide(factory_listener, 0);
        if (owns_wireless(generation, false)) channel_status(1);
        if (owns_wireless(generation, false)) session_status(1);
        pthread_mutex_lock(&listener_lock);
        if (owns_wireless_locked(generation, false)) release_wireless_owner();
        pthread_mutex_unlock(&listener_lock);
        trace("wireless session stopped");
        return 0;
    }
    typedef int (*original_fn)(void *);
    original_fn original = (original_fn)dlsym(RTLD_NEXT,
        "_ZN7carlife7CarLife11stopSessionEv");
    int result = original ? original(object) : -1;
    if (owner && !result) {
        pthread_mutex_lock(&listener_lock);
        if (generation == factory_generation) factory_session_active = false;
        pthread_mutex_unlock(&listener_lock);
    }
    return result;
}

/* Runs on the original Cinemo playback worker after it has a player.
   Empty video parameters select the firmware's configured IVI surface. */
int bind_native_surface(void *player)
    __asm__("_ZN16CinemoProjection4PlayEv");
int bind_native_surface(void *player)
{
    video_action_fn play = (video_action_fn)dlsym(RTLD_NEXT, "_ZN16CinemoProjection4PlayEv");
    if (!play) return -1;
    if (wireless_requested) {
        typedef int (*configure_fn)(void *, void *);
        configure_fn configure = (configure_fn)dlsym(RTLD_DEFAULT,
            "_ZN16CinemoProjection17setVideoParameterERNSt7__cxx1112basic_stringIcSt11char_traitsIcESaIcEEE");
        struct { char *data; size_t length; char small[16]; } parameter = {0};
        parameter.data = parameter.small;
        char message[80];
        int configured = configure ? configure(player, &parameter) : -127;
        snprintf(message, sizeof(message), "wireless Cinemo surface setup=%d", configured);
        trace(message);
        int geometry[10];
        memcpy(geometry, (const char *)player + 0x18, sizeof(geometry));
        char viewport[192];
        snprintf(viewport, sizeof(viewport),
            "Cinemo geometry source=%dx%d video=%d,%d..%d,%d output=%d,%d..%d,%d",
            geometry[0], geometry[1], geometry[2], geometry[3], geometry[4], geometry[5],
            geometry[6], geometry[7], geometry[8], geometry[9]);
        trace(viewport);
        int result = play(player);
        snprintf(message, sizeof(message), "wireless Cinemo play=%d", result);
        trace(message);
        return result;
    }
    return play(player);
}
