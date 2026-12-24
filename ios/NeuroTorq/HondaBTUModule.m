#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>

@interface RCT_EXTERN_MODULE(HondaBTUModule, RCTEventEmitter)
RCT_EXTERN_METHOD(refresh)
RCT_EXTERN_METHOD(setEnabled:(BOOL)enabled)
RCT_EXTERN_METHOD(startRideVoice)
RCT_EXTERN_METHOD(setRideActive:(BOOL)active)
RCT_EXTERN_METHOD(setAllowTap:(BOOL)enabled)
RCT_EXTERN_METHOD(requestPhoneMode)
RCT_EXTERN_METHOD(testVoice)
@end
