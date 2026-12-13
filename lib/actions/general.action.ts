"use server"

import {db} from "@/firebase/admin";
import {generateObject} from "ai";
import {google} from "@ai-sdk/google";
import {feedbackSchema, geminiInterviewModel} from "@/constants";
import {getCurrentUser} from "@/lib/actions/auth.action";

export async function getInterviewsByUserId(userId:string):Promise<Interview[]>{
    const interviews = await db
        .collection('interviews')
        .where('userId', '==', userId)
        .orderBy('createdAt', 'desc')
        .get()

    return interviews.docs.map((doc)=>
        ({
            id : doc.id,
            ...doc.data()
        })) as Interview[];
}

export async function getLatestInterviews(params: GetLatestInterviewsParams):Promise<Interview[]>{
    const {userId, limit=20} = params;

    const interviews = await db
        .collection('interviews')
        .where('finalized', '==', true)
        .where('userId', "!=", userId)
        .limit(limit)
        .get()

    return interviews.docs.map((doc)=>
        ({
            id : doc.id,
            ...doc.data()
        })) as Interview[];
}


export async function getInterviewById(id:string):Promise<Interview | null>{

    const interview = await db
        .collection('interviews')
        .doc(id)
        .get()

    return interview.exists ? {id: interview.id, ...interview.data()} as Interview : null;
}

export async function createFeedback(params : CreateFeedbackParams){
    const {interviewId, transcript} = params;
    const user = await getCurrentUser();
    if (!user || !interviewId || !transcript.some(({role}) => role === "user")) {
        return {success: false, message: "A completed interview is required to generate feedback."};
    }
    if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
        return {success: false, message: "Feedback needs a Gemini API key on the server."};
    }

    try {
        const interview = await getInterviewById(interviewId);
        if (!interview) return {success: false, message: "This interview is no longer available."};

        const formattedTranscript =
            transcript.map((sentence:{role:string; content:string; })=>
                (
                    `- ${sentence.role}: ${sentence.content}\n`
                )).join("");

            const {object :{totalScore, categoryScores, strengths, finalAssessment, areasForImprovement}} =
                await generateObject({
                model: google(geminiInterviewModel,{
                    structuredOutputs:false,
                }),
                schema : feedbackSchema,
                prompt :  `You are an AI interviewer analyzing a mock interview. Your task is to evaluate the candidate based on structured categories. Be thorough and detailed in your analysis. Don't be lenient with the candidate. If there are mistakes or areas for improvement, point them out.
        Transcript:
        ${formattedTranscript}

        Please score the candidate from 0 to 100 in the following areas. Do not add categories other than the ones provided:
        - **Communication Skills**: Clarity, articulation, structured responses.
        - **Technical Knowledge**: Understanding of key concepts for the role.
        - **Problem-Solving**: Ability to analyze problems and propose solutions.
        - **Cultural & Role Fit**: Alignment with company values and job role.
        - **Confidence & Clarity**: Confidence in responses, engagement, and clarity.
        ` ,
                system :"You are a professional interviewer analyzing a mock interview. Your task is to evaluate the candidate based on structured categories"

            })

        const feedback = await db.collection('feedback')
            .add({
                interviewId,
                userId: user.id,
                totalScore,
                categoryScores,
                strengths,
                finalAssessment,
                areasForImprovement,
                transcript,
                createdAt : new Date().toISOString()
            })

        return {
                success:true,
                feedbackId : feedback.id
        }
    }catch(error){
        console.error("Error in saving feedback ", error);

        return {
            success:false
        }
    }
}

export async function getFeedbackByInterviewId(params: GetFeedbackByInterviewIdParams):
    Promise<Feedback | null>{
    const {interviewId, userId} = params;
    const feedback = await db.collection('feedback')
        .where('interviewId', '==', interviewId)
        .where('userId', '==', userId)
        .get();

    const feedbackDoc = feedback.docs.reduce<(typeof feedback.docs)[number] | undefined>((latest, current) => {
        return !latest || current.get('createdAt') > latest.get('createdAt') ? current : latest;
    }, undefined);
    if (!feedbackDoc) return null;

    return{
        id:feedbackDoc.id,
        ...feedbackDoc.data()
    } as Feedback;
}