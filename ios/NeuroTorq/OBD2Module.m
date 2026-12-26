#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>

@interface RCT_EXTERN_MODULE(OBD2Module, RCTEventEmitter)
RCT_EXTERN_METHOD(refresh)
RCT_EXTERN_METHOD(startScan:(nonnull NSNumber *)durationSeconds)
RCT_EXTERN_METHOD(stopScan)
RCT_EXTERN_METHOD(connect:(NSString *)deviceId
                  name:(nullable NSString *)name
                  endpoints:(nullable NSDictionary *)endpoints)
RCT_EXTERN_METHOD(disconnect)
RCT_EXTERN_METHOD(setPidMode:(nonnull NSNumber *)pid mode:(NSString *)mode)
@end
