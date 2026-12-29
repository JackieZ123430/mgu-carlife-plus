"""Exercise the OEM audio dispatcher against host-side stub functions."""

import argparse
from pathlib import Path
import subprocess
import tempfile


HERE = Path(__file__).resolve().parent

PREFIX = r'''
#include <assert.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
static uint64_t fake_ms = 100;
static uint64_t route_clock_ms(void) { return fake_ms; }
typedef void *(*video_instance_fn)(void);
static int wireless_active, wireless_requested, native_ready;
static bool factory_session_active, factory_starting;
static uint64_t music_forwarded, audio_packets, audio_forwarded;
static bool music_initialized, music_announced, music_route_owned, music_paused;
static unsigned music_last_control;
static const char *music_last_drop = "none";
#define MAX_AUDIO_PACKET (256U * 1024U)
'''

MOCK = r'''
static int mock_instances[5], route_state = 1, navigation_state = 1, voice_state = 1;
static int requests, inactive, disconnected, voice_begun, voice_frames, voice_ended, voice_interrupted;
static int music_begun, nav_begun, music_frames, nav_frames, paused, resumed, nav_ended;
static unsigned music_rate, music_channels;

static void *music(void) { return mock_instances; }
static void *navigation(void) { return mock_instances + 1; }
static void *voice(void) { return mock_instances + 2; }
static void *command(void) { return mock_instances + 3; }
static void *service(void) { return mock_instances + 4; }
static void *manager(void *self) { assert(self == service()); return self; }
static int state(void *self, int source)
{
    assert(self == service());
    if (source == 1) return route_state;
    if (source == 2) return navigation_state;
    assert(source == 3);
    return voice_state;
}

static void disconnect(void *self, int source)
{
    assert(self == service() && source == 1);
    disconnected++;
    route_state = 1;
}

static void status(void *self, int enabled)
{
    assert(self == command());
    if (enabled) requests++;
    else inactive++;
}

static void init(void *self, unsigned sample_rate, unsigned channels, unsigned bits)
{
    assert(bits == 16);
    if (self == music()) {
        music_rate = sample_rate;
        music_channels = channels;
        music_begun++;
    } else {
        assert(sample_rate == 48000 && channels == 2);
        if (self == navigation()) nav_begun++;
        else { assert(self == voice()); voice_begun++; }
    }
}

static void packet(void *self, unsigned timestamp, const void *data, unsigned size)
{
    assert(timestamp == 998 && size == 4);
    assert(load_u32(data) == 0x12345678);
    if (self == music()) music_frames++;
    else if (self == navigation()) nav_frames++;
    else { assert(self == voice()); voice_frames++; }
}

static void pause(void *self) { assert(self == music()); paused++; }
static void resume(void *self) { assert(self == music()); resumed++; }
static void end(void *self)
{
    if (self == navigation()) nav_ended++;
    else { assert(self == voice()); voice_ended++; }
}
static void interrupt(void *self) { assert(self == voice()); voice_interrupted++; }

static bool frame(unsigned id, const unsigned *words, unsigned count)
{
    unsigned char payload[16];
    unsigned all[] = {id, 0, 0, 0};
    assert(count <= 3);
    for (unsigned i = 0; i < count; i++) all[i + 1] = words[i];
    for (unsigned i = 0; i <= count; i++) {
        for (unsigned j = 0; j < 4; j++) payload[4 * i + j] = all[i] >> ((3 - j) * 8);
    }
    return submit_audio(payload, 4 + count * 4, 998);
}

static void verify_music_route_recovery(void)
{
    const unsigned format[] = {48000, 2, 16};
    const unsigned new_format[] = {44100, 1, 16};
    const unsigned invalid_format[] = {32000, 1, 8};
    const unsigned sample[] = {0x12345678};
    const unsigned enabled[] = {1}, disabled[] = {0};
    const int prior_requests = requests, prior_init = music_begun, prior_frames = music_frames;

    route_state = OEM_AUDIO_CONNECTED; /* Another session still owns this source. */
    assert(frame(0x10026, enabled, 1));
    assert(frame(0x30001, format, 3));
    assert(frame(0x30001, new_format, 3));
    assert(!frame(0x30001, invalid_format, 3));
    assert(!frame(0x30006, sample, 1));
    assert(requests == prior_requests && music_begun == prior_init && music_frames == prior_frames);

    assert(frame(0x30003, NULL, 0));
    route_state = OEM_AUDIO_DISCONNECTED;
    assert(!frame(0x30006, sample, 1));
    assert(requests == prior_requests);
    assert(frame(0x30004, NULL, 0));
    assert(!frame(0x30006, sample, 1)); /* The focus request is asynchronous. */
    assert(requests == prior_requests + 1 && music_begun == prior_init + 1);
    assert(music_rate == 44100 && music_channels == 1);
    route_state = OEM_AUDIO_CONNECTED;
    assert(frame(0x30006, sample, 1));
    assert(music_frames == prior_frames + 1 && requests == prior_requests + 1);
    stop_wireless_music();

    route_state = OEM_AUDIO_CONNECTED;
    assert(frame(0x30001, format, 3));
    assert(frame(0x10026, enabled, 1));
    assert(frame(0x10026, disabled, 1));
    route_state = OEM_AUDIO_DISCONNECTED;
    assert(!frame(0x30006, sample, 1));
    assert(requests == prior_requests + 1 && music_begun == prior_init + 1);
    /* Focus can return without a new Init on the independent music channel. */
    route_state = OEM_AUDIO_CONNECTED;
    assert(frame(0x10026, enabled, 1));
    assert(!frame(0x30006, sample, 1));
    route_state = OEM_AUDIO_DISCONNECTED;
    assert(!frame(0x30006, sample, 1));
    assert(requests == prior_requests + 2 && music_begun == prior_init + 2);
    route_state = OEM_AUDIO_CONNECTED;
    assert(frame(0x30006, sample, 1));
    assert(music_frames == prior_frames + 2);
    stop_wireless_music();

    route_state = OEM_AUDIO_CONNECTED;
    assert(frame(0x30001, format, 3));
    assert(frame(0x10026, enabled, 1));
    stop_wireless_audio();
    route_state = OEM_AUDIO_DISCONNECTED;
    assert(!frame(0x30006, sample, 1));
    assert(requests == prior_requests + 2 && music_begun == prior_init + 2);
}

static void verify_new_init_after_deferred_pause(void)
{
    const unsigned format[] = {48000, 2, 16}, replacement[] = {44100, 1, 16};
    const unsigned enabled[] = {1}, sample[] = {0x12345678};
    const int initial_requests = requests, initial_frames = music_frames;

    stop_wireless_audio();
    route_state = OEM_AUDIO_CONNECTED; /* Another session owns the source. */
    assert(frame(0x10026, enabled, 1));
    assert(frame(0x30001, format, 3));
    assert(frame(0x30003, NULL, 0));
    assert(frame(0x30001, replacement, 3));
    assert(!frame(0x30006, sample, 1));
    assert(requests == initial_requests);
    route_state = OEM_AUDIO_DISCONNECTED;
    assert(!frame(0x30006, sample, 1)); /* Applying the new Init requests focus. */
    assert(requests == initial_requests + 1);
    assert(music_rate == 44100 && music_channels == 1);
    route_state = OEM_AUDIO_CONNECTED;
    assert(frame(0x30006, sample, 1));
    assert(music_frames == initial_frames + 1);
    stop_wireless_audio();
}

static void verify_focus_across_music_restart(void)
{
    const unsigned format[] = {48000, 2, 16};
    const unsigned sample[] = {0x12345678};
    const unsigned enabled[] = {1}, disabled[] = {0};
    const int initial_requests = requests, initial_frames = music_frames;

    stop_wireless_audio();
    route_state = OEM_AUDIO_DISCONNECTED;
    assert(frame(0x10026, enabled, 1));
    assert(frame(0x30001, format, 3));
    assert(requests == initial_requests + 1);
    assert(frame(0x30002, NULL, 0));
    assert(!frame(0x30006, sample, 1));
    assert(frame(0x30001, format, 3));
    assert(requests == initial_requests + 1);
    assert(!frame(0x30006, sample, 1));
    assert(requests == initial_requests + 2); /* no Manager::connect symbol on this mock */
    route_state = OEM_AUDIO_CONNECTED;
    assert(frame(0x30006, sample, 1));
    assert(music_frames == initial_frames + 1);

    assert(frame(0x30002, NULL, 0));
    assert(frame(0x10026, disabled, 1));
    assert(frame(0x30001, format, 3));
    assert(!frame(0x30006, sample, 1));
    assert(requests == initial_requests + 2);

    assert(frame(0x10026, enabled, 1));
    stop_wireless_audio();
    assert(frame(0x30001, format, 3));
    assert(!frame(0x30006, sample, 1));
    assert(requests == initial_requests + 2); /* transient inactive was never announced */
    stop_wireless_audio();
}


static void verify_resume_without_init(void)
{
    const unsigned format[] = {48000, 2, 16};
    const unsigned sample[] = {0x12345678};
    const unsigned active[] = {1}, idle[] = {0};
    stop_wireless_audio();
    route_state = OEM_AUDIO_DISCONNECTED;
    assert(frame(0x30001, format, 3));
    assert(frame(0x10026, active, 1));
    route_state = OEM_AUDIO_CONNECTED;
    assert(frame(0x30006, sample, 1));
    assert(frame(0x30002, NULL, 0));
    const int calls = requests, samples = music_frames;
    assert(!frame(0x30006, sample, 1));
    assert(requests == calls);
    assert(frame(0x10026, idle, 1));
    assert(frame(BRIDGE_MUSIC_RESUME_REQUEST, NULL, 0));
    assert(!frame(0x30006, sample, 1));
    assert(requests == calls);
    assert(frame(0x10026, active, 1));
    assert(frame(0x30006, sample, 1)); /* short stop: route stayed connected */
    assert(requests == calls && music_frames == samples + 1);
    assert(frame(0x30002, NULL, 0));
    fake_ms += MUSIC_STOP_GRACE_MS;
    expire_music_deadlines();
    assert(frame(0x30004, NULL, 0));
    assert(!frame(0x30006, sample, 1));
    route_state = OEM_AUDIO_CONNECTED;
    assert(frame(0x30006, sample, 1));
    assert(requests == calls + 1 && music_frames == samples + 2);
    stop_wireless_audio();
    route_state = OEM_AUDIO_DISCONNECTED;
    assert(frame(BRIDGE_MUSIC_RESUME_REQUEST, NULL, 0));
    assert(!frame(0x30006, sample, 1));
    assert(requests == calls + 1);
}
static void verify_missed_initial_focus(void)
{
    const unsigned format[] = {48000, 2, 16}, active[] = {1}, idle[] = {0}, sample[] = {0x12345678};
    stop_wireless_audio();
    route_state = OEM_AUDIO_DISCONNECTED;
    const int base = requests, releases = inactive;
    assert(frame(0x10026, active, 1));
    assert(frame(0x30001, format, 3));
    assert(!frame(0x30006, sample, 1));
    fake_ms += 1499;
    assert(!frame(0x30006, sample, 1));
    assert(requests == base + 1);
    fake_ms++;
    assert(!frame(0x30006, sample, 1));
    assert(requests == base + 2);
    for (int i=0; i<200; ++i) assert(!frame(0x30006, sample, 1));
    assert(requests == base + 2);
    fake_ms += 3000;
    route_state = 2;
    assert(!frame(0x30006, sample, 1));
    assert(requests == base + 2);
    route_state = OEM_AUDIO_DISCONNECTED;
    assert(!frame(0x30006, sample, 1));
    fake_ms += 6000;
    assert(!frame(0x30006, sample, 1));
    assert(requests == base + 3 && inactive == releases);
    route_state = OEM_AUDIO_CONNECTED;
    assert(frame(0x30006, sample, 1));
    assert(frame(0x10026, idle, 1));
    route_state = OEM_AUDIO_DISCONNECTED;
    assert(frame(0x10026, active, 1));
    route_state = OEM_AUDIO_CONNECTED;
    assert(frame(0x30006, sample, 1));
    route_state = OEM_AUDIO_DISCONNECTED;
    fake_ms += 5000;
    assert(!frame(0x30006, sample, 1));
    assert(requests == base + 3); /* no retry after successful playback */
    stop_wireless_audio();
}

static int connections;
static void reconnect(void *self, int source)
{
    assert(self == service() && source == OEM_MUSIC_SOURCE && route_state == OEM_AUDIO_DISCONNECTED);
    connections++;
}

static void verify_track_change_grace(void)
{
    const unsigned format[] = {48000, 2, 16}, active[] = {1}, idle[] = {0}, sample[] = {0x12345678};
    stop_wireless_audio();
    route_state = navigation_state = voice_state = OEM_AUDIO_DISCONNECTED;
    audio.connect = reconnect;
    const int releases = inactive, stops = disconnected;
    assert(frame(0x30001, format, 3));
    assert(frame(0x10026, active, 1));
    route_state = OEM_AUDIO_CONNECTED;
    assert(frame(0x30006, sample, 1));
    assert(frame(0x30002, NULL, 0));
    assert(frame(0x10026, idle, 1));
    fake_ms += 150;
    assert(frame(0x30001, format, 3));
    assert(!frame(0x30006, sample, 1)); /* focus not yet restored */
    assert(frame(0x10026, active, 1));
    assert(frame(0x30006, sample, 1));
    fake_ms += 7000;
    expire_music_deadlines();
    assert(disconnected == stops && inactive == releases && !music_stop_due && !music_focus_due);

    /* A user-selected source change during normal playback must be respected. */
    route_state = OEM_AUDIO_DISCONNECTED;
    assert(!frame(0x30006, sample, 1));
    assert(!connections);
    route_state = OEM_AUDIO_CONNECTED;
    assert(frame(0x30006, sample, 1));
    for (int track=0; track<2; track++) {
        assert(frame(0x30002, NULL, 0));
        fake_ms += 150;
        assert(frame(0x30001, format, 3));
        route_state = 3;
        assert(!frame(0x30006, sample, 1));
        assert(connections == track);
        route_state = OEM_AUDIO_DISCONNECTED;
        if (track) {
            fake_ms += 4849;
            assert(!frame(0x30006, sample, 1));
            assert(connections == 1);
            fake_ms++;
        }
        for (int i=0; i<100; i++) assert(!frame(0x30006, sample, 1));
        assert(connections == track + 1);
        route_state = OEM_AUDIO_CONNECTED;
        assert(frame(0x30006, sample, 1));
    }
    assert(frame(0x30002, NULL, 0));
    fake_ms += 100;
    assert(frame(0x40001, format, 3) && frame(0x40003, sample, 1));
    assert(frame(0x50002, format, 3) && frame(0x50003, sample, 1));
    assert(!frame(0x30006, sample, 1)); /* late PCM after Stop */
    assert(frame(0x30001, format, 3)); /* Init without a stream must not retain the route */
    assert(music_stop_due);
    fake_ms += 2399;
    assert(frame(0x30002, NULL, 0)); /* duplicate must not extend the deadline */
    assert(disconnected == stops);
    fake_ms++;
    expire_music_deadlines();
    assert(disconnected == stops + 1 && inactive == releases + 1);
    assert(!music_announced && navigation_audio.initialized && voice_audio.initialized);

    assert(frame(0x30001, format, 3));
    route_state = OEM_AUDIO_CONNECTED;
    assert(frame(0x30006, sample, 1));
    assert(frame(0x10026, idle, 1));
    fake_ms += 5999;
    assert(frame(0x10026, idle, 1));
    assert(music_announced && !frame(0x30006, sample, 1));
    fake_ms++;
    expire_music_deadlines();
    assert(!music_announced && !music_route_owned && disconnected == stops + 2);
    assert(frame(0x10026, active, 1));
    route_state = OEM_AUDIO_CONNECTED;
    assert(frame(0x30006, sample, 1)); /* no Init after focus returns */
    assert(frame(0x30002, NULL, 0));
    stop_wireless_audio();
    assert(!music_stop_due && !music_focus_due && disconnected == stops + 3);
    fake_ms += 7000;
    expire_music_deadlines();
    assert(disconnected == stops + 3);
    puts("PASS: 150ms track gap, guarded reconnect, prompt isolation, stop/focus deadlines and teardown");
}

static void verify_preselected_music(void)
{
    const unsigned format[] = {48000, 2, 16}, active[] = {1}, sample[] = {0x12345678};
    const int starts = requests, frames = music_frames, attempts = connections, stops = disconnected;
    for (int i = 0; i < 2; ++i) {
        stop_wireless_audio();
        route_state = OEM_AUDIO_CONNECTED;
        assert(frame(0x30001, format, 3));
        if (!i) assert(frame(0x30002, NULL, 0)); /* Init, Stop, Active without another Init */
        assert(frame(0x10026, active, 1));
        for (int j=0; j<6350; ++j) assert(!frame(0x30006, sample, 1));
        assert(!music_route_owned && !music_initialized && music_focus_requested);
        struct music_route_snapshot oem = music_route_snapshot();
        assert(oem.service && oem.manager && oem.state == 4);
        printf("Before front source confirmation: 0/6350 forwarded, drop=%s, OEM=%d, owned=%d, focus=%d\n",
               music_last_drop, route_state, music_route_owned, music_focus_requested);
        fflush(stdout);
        /* An occupied source is ambiguous until the front menu confirms CarLife. */
        assert(frame(0x3fffd, NULL, 0) && "preselected CarLife route not acknowledged");
        assert(!music_route_owned);
        for (int j=0; j<10382; ++j) {
            fake_ms += 20;
            assert(frame(0x30006, sample, 1));
        }
        assert(music_announced && music_initialized && music_route_owned && music_retries == 0);
        assert(requests == starts+i+1 && music_frames == frames+10382*(i+1));
        assert(music_rate == 48000 && music_channels == 2 && connections == attempts);
        stop_wireless_audio();
        assert(disconnected == stops+i+1);
    }
    for (int i=0; i<7; ++i) {
        route_state = OEM_AUDIO_CONNECTED;
        assert(frame(0x30001, format, 3));
        assert(frame(0x10026, active, 1));
        if (i == 0) factory_session_active = true;
        if (i == 1) factory_starting = true;
        if (i == 2) wireless_requested = false;
        frame(0x3fffd, NULL, 0);
        if (i == 3) factory_session_active = true;
        if (i == 4) fake_ms += 5000;
        if (i == 5) assert(frame(0x30003, NULL, 0));
        if (i == 6) assert(frame(0x30002, NULL, 0));
        assert(!frame(0x30006, sample, 1) && !music_route_owned);
        factory_session_active = factory_starting = false;
        wireless_requested = 1;
        stop_wireless_audio();
    }
    assert(requests == starts+2 && disconnected == stops+2 && connections == attempts);
    puts("PASS: preselected OEM music, Init/Stop/Active, 2 x 10382 PCM frames, stale confirmation, USB and pause");
}

static void verify_first_play_connection(void)
{
    const unsigned format[] = {48000, 2, 16}, active[] = {1}, sample[] = {0x12345678};
    stop_wireless_audio();
    route_state = OEM_AUDIO_DISCONNECTED;
    audio.connect = reconnect;
    const int prior = connections, base = requests, frames = music_frames;
    assert(frame(0x30001, format, 3));
    assert(frame(0x10026, active, 1));
    assert(!frame(0x30006, sample, 1));
    fake_ms += 1500;
    assert(!frame(0x30006, sample, 1));
    assert(requests == base + 2 && connections == prior);
    fake_ms += 3000;
    route_state = 3; /* Asynchronous connect still in progress. */
    assert(!frame(0x30006, sample, 1));
    assert(connections == prior);
    route_state = OEM_AUDIO_DISCONNECTED;
    assert(!frame(0x30006, sample, 1));
    assert(connections == prior + 1 && requests == base + 2);
    for (int i = 0; i < 200; i++) assert(!frame(0x30006, sample, 1));
    fake_ms += 6000;
    assert(!frame(0x30006, sample, 1));
    assert(connections == prior + 1);
    route_state = OEM_AUDIO_CONNECTED;
    assert(frame(0x30006, sample, 1));
    assert(music_frames == frames + 1);
    route_state = OEM_AUDIO_DISCONNECTED;
    fake_ms += 10000;
    assert(!frame(0x30006, sample, 1));
    assert(connections == prior + 1 && requests == base + 2);
    stop_wireless_audio();
    puts("PASS: initial PCM route recovery, connecting state, throttling and driver override");
}

int main(void)
{
    audio.get_command = command;
    audio.get_music = music;
    audio.get_service = service;
    audio.get_manager = manager;
    audio.music_status = status;
    audio.disconnect = disconnect;
    audio.get_state = state;
    audio.music_init = init;
    audio.music_packet = packet;
    audio.music_pause = pause;
    audio.music_resume = resume;
    navigation_audio.get_channel = navigation;
    voice_audio.get_channel = voice;
    navigation_audio.init = voice_audio.init = init;
    navigation_audio.packet = voice_audio.packet = packet;
    navigation_audio.end = voice_audio.end = end;
    voice_audio.interrupt = interrupt;
    audio_supported = true;
    const unsigned format[] = {48000, 2, 16};
    const unsigned invalid_format[] = {48000, 2, 12};
    const unsigned sample[] = {0x12345678};
    const unsigned enabled[] = {1};

    assert(!frame(0x30001, format, 3));
    wireless_active = wireless_requested = 1;
    assert(!frame(0x30001, format, 3));
    native_ready = 1;
    assert(!frame(0x30001, invalid_format, 3));
    assert(frame(0x30001, format, 3));
    assert(!frame(0x30006, sample, 1));
    assert(frame(0x10026, enabled, 1));
    assert(frame(0x10026, enabled, 1));
    assert(requests == 1);
    route_state = 3;
    assert(!frame(0x30006, sample, 1));
    route_state = 4;
    assert(frame(0x30006, sample, 1));
    assert(frame(0x30003, NULL, 0));
    assert(!frame(0x30006, sample, 1));
    assert(frame(0x30004, NULL, 0));
    assert(frame(0x30006, sample, 1));
    assert(frame(0x30002, NULL, 0));
    assert(frame(0x30002, NULL, 0));
    assert(music_begun == 1 && music_frames == 2 && inactive == 0 && disconnected == 0);
    fake_ms += MUSIC_STOP_GRACE_MS;
    expire_music_deadlines();
    assert(inactive == 1 && disconnected == 1);
    assert(paused == 2 && resumed == 1);

    route_state = 4;
    assert(frame(0x10026, enabled, 1));
    assert(frame(0x30001, format, 3));
    stop_wireless_music();
    assert(disconnected == 1 && route_state == 4);

    assert(!frame(0x40003, sample, 1));
    navigation_state = 5;
    assert(!frame(0x40001, format, 3));
    navigation_state = 1;
    assert(frame(0x40001, format, 3));
    assert(frame(0x40003, sample, 1));
    assert(frame(0x40002, NULL, 0));
    assert(nav_begun == 1 && nav_frames == 1 && nav_ended == 1);
    assert(!frame(0x50003, sample, 1));
    voice_state = 3;
    assert(!frame(0x50002, format, 3));
    voice_state = 1;
    assert(frame(0x50002, format, 3));
    assert(frame(0x50003, sample, 1));
    assert(frame(0x50004, NULL, 0));
    voice_state = 4;
    assert(frame(0x50002, format, 3));
    assert(frame(0x50006, NULL, 0));
    assert(frame(0x50002, format, 3));
    stop_wireless_audio();
    assert(voice_begun == 3 && voice_frames == 1 && voice_ended == 1 && voice_interrupted == 2);
    assert(nav_ended == 1 && disconnected == 1);
    assert(!frame(0x50002, format, 3));
    assert(audio_packets == 9 && audio_forwarded == 4 && music_forwarded == 2);
    verify_music_route_recovery();
    verify_new_init_after_deferred_pause();
    verify_focus_across_music_restart();
    verify_resume_without_init();
    verify_missed_initial_focus();
    verify_track_change_grace();
    verify_first_play_connection();
    verify_preselected_music();
    puts("Factory audio dispatcher passed ownership, readiness, focus, PCM, pause, route recovery and teardown checks");
}
'''


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--zig', type=Path)
    args = parser.parse_args()

    source = (HERE.parent / 'native/factory-bridge.c').read_text(encoding='utf-8')
    dispatcher = source[source.index('static uint32_t load_u32'):source.index('static void session_status')]
    start = dispatcher.index('static pthread_once_t audio_symbols_once')
    end = dispatcher.index('static void *factory_audio_manager')
    dispatcher = dispatcher[:start] + 'static bool audio_supported;\n\n' + dispatcher[end:]
    with tempfile.TemporaryDirectory(prefix='mock-', dir=HERE) as directory:
        fixture = Path(directory) / 'verify.c'
        program = fixture.with_suffix('.exe')
        fixture.write_text(PREFIX + dispatcher + MOCK, encoding='utf-8')
        subprocess.run(([str(args.zig), 'cc'] if args.zig else ['cc']) + ['-Wall', '-Wextra',
                        str(fixture), '-o', str(program)], check=True)
        subprocess.run([str(program)], check=True)


if __name__ == '__main__':
    main()
