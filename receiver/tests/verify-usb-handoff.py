"""Run real bridge entry points against simulated OEM session callbacks."""
import argparse
from pathlib import Path
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
HEADER = r'''
#undef NDEBUG
#include <assert.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#define RTLD_DEFAULT 0
#define RTLD_NEXT 1
#define pthread_mutex_lock(x) ((void)0)
#define pthread_mutex_unlock(x) ((void)0)
static int factory, wireless_requested, wireless_active, native_ready;
static bool factory_session_active, factory_starting;
static void *factory_car_object = &factory, *factory_handler=&factory, *factory_listener=&factory;
static void *factory_video_delegate=&factory, *initialized_projection=&factory;
static unsigned video_width, video_height, touch_count, key_count, music_last_control;
static unsigned video_packets, video_accepted, video_dropped, audio_packets, audio_forwarded;
static unsigned music_forwarded, audio_dropped, audio_rejected_controls;
static const char *music_last_drop;
static struct pending_video { struct pending_video *next; unsigned timestamp; const char *data; unsigned size; } *pending_head;
static int notifications, queued, starts, stops, rejected;
static int stop_wireless(void);
static int close_during_stop;
static void (*during_start)(void), (*during_hide)(void), (*during_play)(void), (*during_show)(void);
static void session_status(int value)
{
    (void)value; ++notifications;
    if (!value && during_start) during_start();
    if (close_during_stop) {
        close_during_stop = 0;
        assert(!stop_wireless());
    }
}
static void channel_status(int value) { (void)value; }
static int rearm_factory_video(void *v) { (void)v; return 0; }
static int invoke_factory_slot(const char *slot, const char *uri) { (void)slot; (void)uri; ++queued; return 0; }
static void trace(const char *s) { (void)s; }
static void stop_wireless_audio(void) {}
static void clear_pending(void) {}
static void clear_wireless_guidance(void) {}
static int usb_start(void *object, int type, const void *id) {
    assert(object==factory_car_object && type==0 && id); ++starts; return rejected ? -1 : 0;
}
static int usb_stop(void *object) { assert(object==factory_car_object); ++stops; return 0; }
/* The P18 media worker preserves its player on Pause and destroys it on
   Stop. A subsequent wired connection normally reuses that player. */
static int video, retained=1, pauses, releases, resets, remote_off;
static void *get_video(void) { return &video; }
static int video_pause(void *object) {
    assert(object==&video && retained); ++pauses; return 0;
}
static int video_stop(void *object) {
    assert(object==&video); ++releases; retained=0; return 0;
}
static int remote_video(void *object,int state) {
    assert(object==&video && state==0 && pauses==remote_off+1); ++remote_off; return 0;
}
static void first_frame(void *object) {
    assert(object==&video);
    if (remote_off==resets) return; /* reset during a fresh wireless start */
    assert(remote_off==resets+1); ++resets;
}
static int hidden, shown, plays, supply_player;
static void hide_screen(void *object, int reason) {
    assert(object == factory_listener && reason == 0);
    ++hidden;
    if (during_hide) during_hide();
}
static void show_screen(void *object) {
    assert(object==factory_listener); ++shown;
    if (during_show) during_show();
}
static void clear_options(void *object,int opts) { assert(object==&video && opts==0x12); }
static int size_video(void *object,int h,int w) { assert(object==&video && h==720 && w==1920); return 0; }
static int play_video(void *object) {
    assert(object==&video); ++plays;
    if (during_play) during_play();
    return 0;
}
static void *dlsym(int where,const char *symbol) {
    if (where==RTLD_NEXT) return strstr(symbol,"startSession") ? (void*)usb_start : (void*)usb_stop;
    if (supply_player) {
        if (strstr(symbol,"onRemoteScreenActive")) return (void*)show_screen;
        if (strstr(symbol,"onSessionStatusChanged")) return (void*)session_status;
        if (strstr(symbol,"setVideoStreamInfo")) return (void*)size_video;
        if (strstr(symbol,"VideoPlayerStub4Play")) return (void*)play_video;
        if (strstr(symbol,"CinemoProjection11getInstance")) return (void*)get_video;
        if (strstr(symbol,"CinemoProjection12clearOptions")) return (void*)clear_options;
    }
    if (strstr(symbol,"onRemoteScreenInactive")) return (void*)hide_screen;
    if (!strcmp(symbol,"_Z16GetVideoInstancev") ||
        !strcmp(symbol,"_ZN18CommandChannelStub11getInstanceEv") ||
        !strcmp(symbol,"_ZN16VideoChannelStub11getInstanceEv")) return (void*)get_video;
    if (!strcmp(symbol,"_ZN15VideoPlayerStub5PauseEv")) return (void*)video_pause;
    if (!strcmp(symbol,"_ZN15VideoPlayerStub4StopEv")) return (void*)video_stop;
    if (!strcmp(symbol,"_ZN18CommandChannelStub20setRemoteVideoStatusE17RemoteVideoStatus")) return (void*)remote_video;
    if (!strcmp(symbol,"_ZN16VideoChannelStub14InitFirstPFlagEv")) return (void*)first_frame;
    return NULL;
}
'''
CASES = r'''
static void takeover(void)
{
    struct { const char *data; size_t length; } device={"4,7",3};
    during_start=during_hide=during_play=during_show=NULL;
    assert(!wireless_start_session(&factory,0,&device));
}
int main(void)
{
    struct { const char *data; size_t length; } usb={"1,9",3}, fake={"0,0",3};
    /* The HMI stops Wi-Fi, then starts USB while the old TCP peer is still closing. */
    wireless_requested=wireless_active=native_ready=1;
    close_during_stop = 1;
    assert(!wireless_stop_session(&factory));
    assert(!queued && notifications==1 && hidden==1);
    assert(retained && !releases && pauses==1 && resets==1);
    assert(!wireless_start_session(&factory,0,&usb));
    int before=notifications;
    assert(!stop_wireless());
    assert(notifications==before && !queued && !stops && starts==1);
    assert(!wireless_active && !native_ready && !wireless_requested);
    assert(begin_wireless(1920,720)==-4);
    assert(!wireless_stop_session(&factory) && stops==1);
    assert(begin_wireless(1920,720)!=-4);
    /* A real start supersedes an unacknowledged synthetic Qt start. */
    wireless_active=wireless_requested=1;
    assert(!wireless_start_session(&factory,0,&usb));
    assert(!wireless_active && !wireless_requested);
    assert(wireless_start_session(&factory,0,&fake)!=0);
    assert(starts==2);
    assert(pauses==1 && resets==1); /* wireless video had not started */
    assert(!stop_wireless() && notifications==before);
    assert(!wireless_stop_session(&factory) && stops==2);
    /* Socket closes first. A queued wireless stop must not stop the new USB session. */
    wireless_active=wireless_requested=native_ready=1;
    assert(!stop_wireless() && queued==1);
    assert(!wireless_start_session(&factory,0,&usb));
    assert(retained && pauses==2 && resets==2);
    assert(!wireless_stop_session(&factory) && stops==2);
    assert(pauses==2 && hidden==1);
    assert(begin_wireless(1920,720)==-4);
    assert(!wireless_stop_session(&factory) && stops==3);
    assert(begin_wireless(1920,720)!=-4);
    /* A failed USB open must not leave a permanent lock. */
    rejected=1;
    assert(wireless_start_session(&factory,0,&usb)==-1);
    assert(begin_wireless(1920,720)!=-4);
    /* Only the initial HMI stop hid the screen. Late closes left USB alone. */
    assert(hidden==1);
    /* Without the HMI handler, the fallback must hide the screen exactly once. */
    factory_handler=NULL;
    wireless_active=wireless_requested=native_ready=1;
    assert(!stop_wireless() && hidden==2);
    assert(!stop_wireless() && hidden==2);
    assert(retained && pauses==3 && resets==3);
    /* A raw cable pull may never call stopSession. An old idle reply must
       not retire a later USB session, even for the very same phone. */
    rejected=0;
    assert(!wireless_start_session(&factory,0,&usb));
    uint32_t previous=factory_generation;
    assert(!wireless_start_session(&factory,0,&usb));
    retire_unplugged_factory(previous);
    retire_unplugged_factory(0);
    assert(begin_wireless(1920,720)==-4);
    factory_starting=true;
    retire_unplugged_factory(factory_generation);
    assert(factory_session_active);
    factory_starting=false;
    retire_unplugged_factory(factory_generation);
    assert(!factory_session_active && begin_wireless(1920,720)!=-4);
    assert(stops==3 && hidden==2);
    factory_handler=&factory;
    for (int trip=0;trip<20;++trip) {
        wireless_active=wireless_requested=native_ready=1;
        if (trip%2) assert(!wireless_stop_session(&factory));
        assert(!wireless_start_session(&factory,0,&usb));
        assert(!stop_wireless());
        assert(retained && !releases && resets==4+trip && pauses==resets);
        assert(!wireless_stop_session(&factory));
    }
    puts("PASS: 20 wireless-to-USB handoffs retain player, reset video and pause exactly once");
    puts("PASS: physical unplug without stopSession, stale USB generation, no extra hide or OEM stop");
    puts("PASS: USB owns playback, late wireless cleanup is silent, stale start rejected, failed USB open releases ownership");
    supply_player=1;
    for (int late=0;late<2;++late) {
        /* The Qt stop is still pending when the new USB session is unplugged.
           Keep blocking until idle confirmation, then let wireless start. */
        wireless_active=wireless_requested=native_ready=1;
        assert(!stop_wireless());
        assert(!wireless_start_session(&factory,0,&usb));
        assert(begin_wireless(1920,720)==-4);
        retire_unplugged_factory(factory_generation);
        assert(begin_wireless(1920,720)==0 && "superseded stop blocked Wi-Fi after confirmed unplug");
        if (late) assert(!wireless_stop_session(&factory)); /* old queued callback before the new Qt start */
        assert(wireless_active && wireless_requested && !native_ready);
        assert(!wireless_start_session(&factory,0,&fake));
        assert(native_ready && shown==late+1 && plays==shown);
        assert(!wireless_stop_session(&factory)); /* actual user stop for the new session */
        assert(!wireless_active && !wireless_requested && !native_ready);
    }
    puts("PASS: missing or delayed queued stop cannot block the next wireless launch after USB unplug");
    const int displayed=shown;
    assert(!begin_wireless(1920,720));
    during_start=takeover;
    wireless_start_session(&factory,0,&fake);
    assert(factory_session_active && !native_ready && !wireless_active);
    assert(plays==displayed && shown==displayed);
    assert(!wireless_stop_session(&factory));
    assert(!begin_wireless(1920,720));
    assert(!wireless_start_session(&factory,0,&fake));
    before=notifications;
    during_hide=takeover;
    assert(!wireless_stop_session(&factory));
    assert(factory_session_active && notifications==before);
    assert(!wireless_stop_session(&factory));
    for (int i=0;i<2;++i) {
        const int was_shown=shown, was_paused=pauses;
        assert(!begin_wireless(1920,720));
        if (i) during_show=takeover;
        else during_play=takeover;
        wireless_start_session(&factory,0,&fake);
        assert(factory_session_active && !native_ready && !wireless_active);
        assert(retained && pauses==was_paused+1 && shown==was_shown+i);
        assert(!wireless_stop_session(&factory));
    }
    assert(!begin_wireless(1920,720));
    assert(!wireless_start_session(&factory,0,&fake));
    assert(!stop_wireless() && begin_wireless(1920,720)==-4);
    assert(!wireless_stop_session(&factory));
    assert(!wireless_active && !wireless_requested && !native_ready);
    puts("PASS: reentrant USB takeover cancels obsolete wireless show and disconnect notifications");
}
'''

def harness():
    src=(HERE.parent/'native/factory-bridge.c').read_text(encoding='utf-8')
    def part(begin, end):
        return src[src.index(begin):src.index(end,src.index(begin))]
    return (HEADER + part('typedef void (*constructor_fn)', 'static void *factory_video_delegate') +
            part('static void clear_wireless_guidance(void);', '/* Preserve the factory SPS') +
            part('int wireless_start_session(void *object, int type, const void *id)\n{',
                 '/* Runs on the original Cinemo playback worker') + CASES)

if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--zig')
    args=parser.parse_args()
    with tempfile.TemporaryDirectory(dir=HERE) as folder:
        src=Path(folder)/'usb.c'
        src.write_text(harness(),encoding='utf-8')
        exe=src.with_suffix('.exe')
        subprocess.run(([args.zig,'cc'] if args.zig else ['cc'])+
                       ['-Wall','-Wextra','-Werror',str(src),'-o',str(exe)],check=True)
        subprocess.run([str(exe)],check=True)
