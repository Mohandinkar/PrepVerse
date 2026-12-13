"use client"

import React, {useEffect, useRef, useState} from 'react'
import Image from "next/image";
import {cn} from "@/lib/utils";
import {useRouter} from "next/navigation";
import {toast} from "sonner";
import {vapi} from "@/lib/vapi.sdk";
import {interviewer} from "@/constants";
import {createFeedback} from "@/lib/actions/general.action";

enum CallStatus{
    INACTIVE = 'INACTIVE',
    CONNECTING = 'CONNECTING',
    ACTIVE = 'ACTIVE',
    FINISHED = 'FINISHED'
}

interface savedMessage{
    role : 'user' | 'system' | 'assistant',
    content : string
}


const Agent = ({userName, userId, type, interviewId, questions}: AgentProps) => {

    const router =useRouter();
    const [isSpeaking, setIsSpeaking] = useState(false);
    const [callStatus, setCallStatus] = useState<CallStatus>(CallStatus.INACTIVE);
    const [messages, setMessages] = useState<savedMessage[]>([]);
    const [saveFailed, setSaveFailed] = useState(false);
    const callId = useRef<string>(null);
    const connected = useRef(false);
    const failureStage = useRef<string>(null);
    const saving = useRef(false);

    useEffect(()=>{
        const onCallStart = () => {
            connected.current = true;
            setCallStatus(CallStatus.ACTIVE);
        };
        const callEnd = () => {
            setIsSpeaking(false);
            if (connected.current) {
                connected.current = false;
                setCallStatus(CallStatus.FINISHED);
            }
        };

        const onMessage = (message : Message)=>{
            if (message.type === 'transcript' && message.transcriptType === 'final' && message.transcript?.trim()) {
                const newMessage = {role:message.role, content:message.transcript}

                setMessages((prev)=>[...prev, newMessage]);
            }
        }

        const onSpeechStart = ()=> setIsSpeaking(true);
        const onSpeechEnd = ()=> setIsSpeaking(false);

        const onError = (error : Error)=> console.log('Error',error);
        const onCallStartFailed = ({stage}: {stage: string}) => {
            failureStage.current = stage;
        };

        vapi.on('call-start', onCallStart);
        vapi.on('call-start-failed', onCallStartFailed);
        vapi.on('call-end', callEnd);
        vapi.on('message', onMessage);
        vapi.on('speech-start', onSpeechStart);
        vapi.on('speech-end', onSpeechEnd);
        vapi.on('error', onError);

        return ()=>{
            vapi.off('call-start', onCallStart);
            vapi.off('call-start-failed', onCallStartFailed);
            vapi.off('call-end', callEnd);
            vapi.off('message', onMessage);
            vapi.off('speech-start', onSpeechStart);
            vapi.off('speech-end', onSpeechEnd);
            vapi.off('error', onError);
        }
    }, [])

    useEffect(() => {
        const requestId = callId.current;
        if (callStatus !== CallStatus.FINISHED || saving.current || !requestId) return;

        if (!messages.some(({role}) => role === "user")) {
            toast.error(type === "generate"
                ? "Complete and confirm the interview setup before ending the call."
                : "Answer at least one interview question before ending the call.");
            setCallStatus(CallStatus.INACTIVE);
            return;
        }

        saving.current = true;
        async function saveCall() {
            try {
                if (type === "generate") {
                    const response = await fetch("/api/vapi/generate", {
                        method: "POST",
                        headers: {"Content-Type": "application/json"},
                        body: JSON.stringify({requestId, transcript: messages}),
                    });
                    const result = await response.json();
                    if (response.ok && result.success) {
                        toast.success("Interview saved.");
                        router.push("/");
                        router.refresh();
                        return;
                    }
                    toast.error(result.message ?? "Could not save the interview.");
                    setSaveFailed(response.status >= 500);
                } else if (interviewId && userId) {
                    const result = await createFeedback({interviewId, userId, transcript: messages});
                    if (result.success && result.feedbackId) {
                        router.push(`/interview/${interviewId}/feedback`);
                        return;
                    }
                    toast.error(result.message ?? "Could not save the feedback.");
                }
            } catch {
                toast.error("Could not save this call. Please try again.");
                setSaveFailed(type === "generate");
            } finally {
                saving.current = false;
                setCallStatus(CallStatus.INACTIVE);
            }
        }

        void saveCall();
    }, [callStatus, interviewId, messages, router, type, userId]);

    const handleCall = async () => {
        const assistant = type === "generate" ? process.env.NEXT_PUBLIC_VAPI_ASSISTANT_ID : interviewer;
        if (!process.env.NEXT_PUBLIC_VAPI_WEB_TOKEN || !assistant) {
            toast.error("Voice calls are unavailable. Check the Vapi configuration.");
            return;
        }

        setCallStatus(CallStatus.CONNECTING);
        failureStage.current = null;
        callId.current = crypto.randomUUID();
        connected.current = false;
        setMessages([]);
        setSaveFailed(false);
        try {
            const call = type === "generate"
                ? await vapi.start(assistant)
                : await vapi.start(assistant, {
                    variableValues: {questions: questions?.map((question) => `-${question}`).join('\n') ?? ""},
                });
            if (call) return;
        } catch (error) {
            console.error("Failed to start the Vapi call", error);
        }

        connected.current = false;
        setCallStatus(CallStatus.INACTIVE);
        toast.error(failureStage.current === "microphone-preflight"
            ? "Allow microphone access and check that a microphone is connected."
            : "The voice connection failed. Please try again.");
    }

    const handleDisconnect = () => {
        connected.current = false;
        setIsSpeaking(false);
        setCallStatus(CallStatus.FINISHED);
        void vapi.stop().catch((error) => console.error("Failed to stop the Vapi call", error));
    }

    const latestMessage = messages[messages.length - 1]?.content;
    const callButtonLabel = {
        [CallStatus.INACTIVE]: "Call",
        [CallStatus.CONNECTING]: "Connecting…",
        [CallStatus.ACTIVE]: "End",
        [CallStatus.FINISHED]: "Saving…",
    }[callStatus];

    return (
        <>
        <div className="call-view">

            <div className="card-interviewer">
                <div className="avatar">
                    <Image src="/ai-avatar.png" alt="vapi" width={65} height={54}
                    className="object-cover"/>
                    {isSpeaking && <span className="animate-speak"></span>
                    }
                </div>
                <h3>AI Interviewer</h3>
            </div>

            <div className="card-border">
                <div className="card-content">
                    <Image src="/user-avatar.png" alt="user-avatar" width={540} height={540}
                    className="object-cover rounded-full size-[120px]"/>

                    <h3>{userName}</h3>
                </div>
            </div>
        </div>

            {
                messages.length > 0 && (
                    <div className="transcript-border">
                        <div className="transcript">
                            <p key={latestMessage}
                            className={cn('transition-opacity duration-500 opacity-0',
                            'animate-fadeIn opacity-100')}> {latestMessage}</p>

                        </div>
                    </div>
                )
            }
            <div className="w-full flex justify-center">
                {callStatus !== 'ACTIVE' ? (
                    <button className="relative btn-call" onClick={handleCall} disabled={callStatus !== CallStatus.INACTIVE}>
                        <span className={cn("absolute animate-ping rounded-full opacity-75",
                            callStatus!=='CONNECTING' && 'hidden')}/>

                        <span>
                            {callButtonLabel}
                        </span>

                    </button>
                ) : (
                    <button className="btn-disconnect" onClick={handleDisconnect}>
                        End
                    </button>
                )}
                {saveFailed && callStatus === CallStatus.INACTIVE && (
                    <button type="button" className="btn-secondary ml-3" onClick={() => setCallStatus(CallStatus.FINISHED)}>
                        Retry saving
                    </button>
                )}
            </div>
        </>
    )
}
export default Agent
