// The animated intro and guide share the level buffer without accessing disk.
.macro resident_screen(source, end) {
    jsr begin_loading
    lda #<source
    sta MEMCP_SRCVECT
    lda #>source
    sta MEMCP_SRCVECT+1
    ldx #<end
    ldy #>end
    jmp unpack_level
}

load_power_guide:
    resident_screen(guide_chars, guide_end)

load_level_screen:
    jsr reset_blasts
    lda #0
    sta drillHits
    sta doubleHits
    cpx #0
    bne load_disk_level
    resident_screen(level0_chars, level0_end)

load_disk_level:
    // LEVEL1 through LEVEL99. Keep the name length for retries.
    lda #6
    sta filenameLength
    txa
    cmp #10
    bcc !single+
    inc filenameLength
    ldy #$30
!tens:
    iny
    sbc #10
    cmp #10
    bcs !tens-
    sty level_filename+5
    ora #$30
    sta level_filename+6
    bne !ready+
!single:
    clc
    adc #$30
    sta level_filename+5
!ready:
    lda #0
    sta SPENA
    jsr begin_loading
start_attempts:
    lda #1
    sta retriesLeft
retry_level:
    lda #1
    sta diskBusy
    lda #0
    sta diskPulse
    jsr $ff90                   // SETMSG: suppress KERNAL status text
    lda filenameLength
    ldx #<level_filename
    ldy #>level_filename
    jsr $ffbd                   // SETNAM
    lda #1
    ldx #8
    ldy #0
    jsr $ffba                   // SETLFS: device 8, use address in X/Y
    lda #0
    sta talkPolls
    lda #64
    sta talkPolls+1
    lda $01
    pha
    tsx
    stx loadStack
    lda $01
    and loadBankMask
    sta $01
    lda #0
    ldx #<PackedLevel
    ldy #>PackedLevel
    jsr $ffd5                   // LOAD returns the exclusive end in X/Y
    bcc !loaded+
    tax
    pla
    sta $01
    // Virtual IEC devices may only respond to calls through ROM. Retry
    // DEVICE NOT PRESENT once there, then keep using ROM for this session.
    cpx #5
    bne level_error
    lda loadBankMask
    cmp #$ff
    beq level_error
    lda #$ff
    sta loadBankMask
    jmp retry_level
!loaded:
    pla
    sta $01
    cpy #>LevelBuffer
    bcs level_error
    lda #<PackedLevel
    sta MEMCP_SRCVECT
    lda #>PackedLevel
    sta MEMCP_SRCVECT+1
    jmp unpack_level

level_error:
    jsr stop_disk_pulse
    cli
    ldx #retry_text_end-retry_text-1
!:
    lda retry_text,x
    sta SCREENRAM+40*12+3,x
    lda #1
    sta COLORRAM+40*12+3,x
    dex
    bpl !-
!:
    jsr retry_button
    bne !-
!:
    jsr retry_button
    beq !-
    jmp start_attempts

retry_button:
    lda CIAPRB
    eor #$ff
    and #(MouseFire | PaddleFire)
    rts

stop_disk_pulse:
    lda #0
    sta diskBusy
    sta EXTCOL
    rts

diskBusy: .byte 0
diskPulse: .byte 0
diskColors: .byte 6,14,3,14,6,0,0,0
filenameLength: .byte 6
level_filename: .byte $4c,$45,$56,$45,$4c,$30,$30 // PETSCII LEVEL00
retry_text: .text "disk 8? fire retry"
retry_text_end:

// CCPack tokens: 1..127 literal bytes, $80..$ff copy 3..130 bytes
// from a one-byte distance behind the write pointer. Zero ends the stream.
packedEnd: .word 0
unpack_level:
    stx packedEnd
    sty packedEnd+1
    cli
    lda #<LevelBuffer
    sta MEMCP_DSTVECT
    lda #>LevelBuffer
    sta MEMCP_DSTVECT+1
    ldy #0
next_token:
    jsr packed_byte
    beq unpack_done
    bmi copy_match
    tax
!literal:
    jsr packed_byte
    jsr emit_byte
    dex
    bne !literal-
    beq next_token

copy_match:
    and #$7f
    clc
    adc #3
    tax
    jsr packed_byte
    beq bad_stream
    sta ZeroPage_PtrLo
    sec
    lda MEMCP_DSTVECT
    sbc ZeroPage_PtrLo
    sta ZeroPage_PtrLo
    lda MEMCP_DSTVECT+1
    sbc #0
    cmp #>LevelBuffer
    bcc bad_stream
    sta ZeroPage_PtrHi
!copy:
    lda (ZeroPage_PtrLo),y
    jsr emit_byte
    inc ZeroPage_PtrLo
    bne !+
    inc ZeroPage_PtrHi
!:
    dex
    bne !copy-
    beq next_token

unpack_done:
    lda MEMCP_SRCVECT
    cmp packedEnd
    bne bad_stream
    lda MEMCP_SRCVECT+1
    cmp packedEnd+1
    bne bad_stream
    lda MEMCP_DSTVECT
    cmp #<(LevelBuffer+LevelBytes)
    bne bad_stream
    lda MEMCP_DSTVECT+1
    cmp #>(LevelBuffer+LevelBytes)
    bne bad_stream
    jsr stop_disk_pulse
    lda #<LevelBuffer
    sta ZeroPage_PtrLo
    lda #>LevelBuffer
    sta ZeroPage_PtrHi
    jmp load_screen

bad_stream:
    jmp level_error

packed_byte:
    lda MEMCP_SRCVECT
    cmp packedEnd
    bne !+
    lda MEMCP_SRCVECT+1
    cmp packedEnd+1
    beq abort_byte
!:
    lda (MEMCP_SRCVECT),y
    inc MEMCP_SRCVECT
    bne !+
    inc MEMCP_SRCVECT+1
!:
    cmp #0
    rts

emit_byte:
    sta (MEMCP_DSTVECT),y
    inc MEMCP_DSTVECT
    bne !+
    inc MEMCP_DSTVECT+1
    lda MEMCP_DSTVECT+1
    cmp #$1c                    // Never write into the title colours
    bcs abort_byte
!:
    rts

abort_byte:
    pla                         // Discard the byte routine's return address
    pla
    jmp level_error

// The stock KERNAL masks IRQs even while waiting seconds for the drive.
// Shadow it once in the RAM beneath ROM. Only LOAD banks in this copy.
// Only patch known serial wait loops on compatible ROMs.
loadBankMask: .byte $ff
prepare_disk_music:
    lda $ed24
    cmp #$20
    bne !skip+
    lda $eea9
    cmp #$ad
    bne !skip+
    ldx #4
!check:
    lda $ed5a,x
    cmp dataWait,x
    bne !skip+
    lda $edd6,x
    cmp talkWait,x
    bne !skip+
    lda $ee1b,x
    cmp clockWait,x
    bne !skip+
    dex
    bpl !check-

    lda #0
    sta ZeroPage_PtrLo
    tay
    lda #$e0
    sta ZeroPage_PtrHi
!copy:
    lda (ZeroPage_PtrLo),y
    sta (ZeroPage_PtrLo),y
    iny
    bne !copy-
    inc ZeroPage_PtrHi
    bne !copy-

    lda #<sample_data
    sta $ed5b
    lda #>sample_data
    sta $ed5c
    lda #<sample_talk
    sta $edd7
    lda #>sample_talk
    sta $edd8
    lda #<sample_bus
    sta $ee1c
    lda #>sample_bus
    sta $ee1d
    lda #$fd                    // Clear HIRAM, leave I/O visible
    sta loadBankMask
!skip:
    rts

dataWait:  .byte $20,$a9,$ee,$90,$fb  // JSR $eea9 / BCC back
talkWait:  .byte $20,$a9,$ee,$30,$fb  // JSR $eea9 / BMI back
clockWait: .byte $20,$a9,$ee,$10,$fb  // JSR $eea9 / BPL back

// During command transmission, service music only while DATA is still
// low. Once the listener is ready, proceed directly to the bit transfer.
sample_data:
    jsr $eea9
    bcc sample_bus
    rts

// Allow a pending raster IRQ before resampling the bus. The 6510
// executes one instruction after CLI before accepting an interrupt.
// Keep the actual bit transfers and EOI timing under SEI.
sample_bus:
    cli
    nop
    sei
    jmp $eea9

// During TALK turnaround the stock KERNAL waits forever at $edd6 if the
// drive never takes CLK low. Bound this wait to 16384 samples per LOAD.
// The ROM caller tests N, so return its original sample on success.
talkPolls: .word 0
loadStack: .byte 0
retriesLeft: .byte 0
sample_talk:
    jsr $eea9
    bpl !return+
    dec talkPolls
    bne !waiting+
    dec talkPolls+1
    beq talk_timeout
!waiting:
    lda #$80
!return:
    rts

talk_timeout:
    // IRQs are masked here. Discard the interrupted LOAD's stack frames,
    // restore the caller's bank and release ATN, CLK and DATA on CIA2.
    ldx loadStack
    txs
    pla
    sta $01
    lda CI2PRA
    and #$c7
    sta CI2PRA
    lda #0
    sta $94                     // Discard any pending serial output byte
    cli
    lda retriesLeft
    beq !failed+
    dec retriesLeft
    jmp retry_level
!failed:
    jmp level_error
