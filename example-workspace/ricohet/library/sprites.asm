// Each VIC-II sprite occupies one 64-byte slot. Use the first frame for
// static artwork so adding animation frames cannot shift the other slots.
*=$2000 "Sprite - Paddle"
paddleSpriteData:
    CCSprite("../graphics/paddle.sprite", 0)

* = * "Sprite - Wide Paddle"
widePaddleSpriteData:
    CCSprite("../graphics/paddle-wide.sprite", 0)

* = * "Itema Logo Swoosh"
itemaLogoSwoosh:
    CCSprite("../graphics/logo-swoosh.sprite", 0)

* = * "Itema Logo Ball"
itemaLogoBall:
    CCSprite("../graphics/logo-ball.sprite", 0)

* = * "Ball Sprites"
ballSpriteStart:
    CCSprite("../graphics/ball.sprite")
    .if (* - ballSpriteStart != 12 * 64) .error "Expected 12 ball frames"
