#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>

@interface RCT_EXTERN_MODULE(HondaBTUModule, RCTEventEmitter)
RCT_EXTERN_METHOD(refresh)
RCT_EXTERN_METHOD(setEnabled:(BOOL)enabled)
RCT_EXTERN_METHOD(setThreshold:(nonnull NSNumber *)ms)
RCT_EXTERN_METHOD(setAllowTap:(BOOL)enabled)
RCT_EXTERN_METHOD(testVoice)
@end
