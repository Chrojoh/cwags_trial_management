import { NextRequest, NextResponse } from 'next/server';
import { getServiceRoleClient } from '@/lib/apiAuth';
export async function POST(request: NextRequest,{params}:{params:Promise<{trialId:string}>}){
 const {trialId}=await params; try { const b=await request.json(); const name=String(b.name||'').trim().slice(0,160), email=String(b.email||'').trim().toLowerCase().slice(0,254), seat=String(b.seat_type||'');
 if(!name||!/^\S+@\S+\.\S+$/.test(email)||!['handler','audit'].includes(seat)) return NextResponse.json({error:'Name, email, and a valid space type are required.'},{status:400});
 const {data,error}=await getServiceRoleClient().rpc('register_trial_seminar_guest',{p_trial_id:trialId,p_name:name,p_email:email,p_phone:String(b.phone||'').slice(0,64),p_emergency:String(b.emergency_contact||'').slice(0,240),p_seat_type:seat,p_dog_name:String(b.dog_name||'').slice(0,120),p_organization:String(b.organization_name||'').slice(0,160)});
 if(error){if(error.code==='42883') return NextResponse.json({error:'The guest seminar registration migration is not installed.'},{status:409}); throw error;} return NextResponse.json({success:true,registration:data});
 }catch(error){console.error('Guest seminar registration failed',error);return NextResponse.json({error:'Unable to register for the seminar.'},{status:500});}
}
