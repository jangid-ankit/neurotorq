#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>

@interface RCT_EXTERN_MODULE(VoiceSessionModule, RCTEventEmitter)
RCT_EXTERN_METHOD(getSnapshot:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(setAudioMode:(NSString *)mode)
RCT_EXTERN_METHOD(setUseA2DPForDockedTTS:(BOOL)enabled)
RCT_EXTERN_METHOD(beginTurn:(NSString *)mode
                  useA2DPForDockedTTS:(BOOL)useA2DPForDockedTTS
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(setPhase:(NSString *)phase)
RCT_EXTERN_METHOD(prepareForTTS:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(endTurn:(NSString *)reason)
@end
